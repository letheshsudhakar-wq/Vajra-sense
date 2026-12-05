"""Point-in-time features for the mule-account model, built with DuckDB.

One row per (account, window). A window is a scoring period [ws, we), for example one quarter,
mirroring the leaderboard ("used as a mule on at least one day in the scored window").

Rules that keep the features honest (see ml/explore/README.md):
  * Transactions: only rows dated before `we` are used. Activity inside the window is allowed
    (the organisers allow evaluation-period transactions); history is the `history_days` before ws.
  * Labels and label-like tables (mule flags, alerts, liens, complaints, negative registry) are
    used as features only when dated strictly before ws.
  * Snapshot fields that record the bank's reaction to a flag (status, status_code_raw,
    lien_amount, close_date) are never used.
  * Every feature group is optional: if a table or column is missing, the group is skipped and
    the report says so. Nothing is filled with invented values; LightGBM handles NULLs.

Column prefixes = feature groups (used for the ablation table):
  w_ window flow      h_ history       r_ change vs own history
  s_ account static   c_ customer / identity
  p_ prior labels     g_ graph (shared counterparties with known mules)
  l_ mule layers (money flowing out of known / reported mules, across banks via UPI IDs)
  d_ device / session (D3)
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Callable

from common import Ctx, MissingTable

# Snapshot columns that would leak the label (the bank's reaction to a flag) - never used.
LEAKY_ACCOUNT_COLS = {"status", "status_code_raw", "lien_amount", "close_date", "snapshot_date"}
ACCOUNT_CATS = ["bank_id", "product_family", "product_code", "scheme_type", "open_channel", "mode_of_operation"]
ACCOUNT_NUMS = ["has_nomination", "minor_flag", "debit_card_flag", "cheque_book_flag", "upi_flag",
                "mobile_banking_flag", "internet_banking_flag", "sms_alert_flag", "od_limit"]
CUSTOMER_CATS = ["gender", "occupation", "income_band", "rural_urban", "kyc_risk_rating", "customer_type",
                 "preferred_language", "state"]
CUSTOMER_NUMS = ["declared_annual_income", "pan_available", "aadhaar_seeded", "email_available"]

GROUPS = {
    "w_": "window flow", "h_": "history", "r_": "change vs history", "s_": "account static",
    "c_": "customer / identity", "p_": "prior labels", "g_": "graph", "l_": "mule layers",
    "d_": "device / session",
}

# network.month counts months from April 2024 (0..23 = Apr 2024 .. Mar 2026, matching payee_daily_payers).
NETWORK_EPOCH = date(2024, 4, 1)
# A payee with this many payers in the window (or a merchant) is a hub: kept, never expanded through.
HUB_MIN_PAYERS = 25
LAYER_MAX_HOPS = 50  # safety cap only: layers are followed until no new account is reached


def _network_month(d: date) -> int:
    return (d.year - NETWORK_EPOCH.year) * 12 + (d.month - NETWORK_EPOCH.month)


@dataclass(frozen=True)
class Window:
    start: date
    end: date  # exclusive

    @property
    def key(self) -> str:
        return f"{self.start:%Y%m%d}_{self.end:%Y%m%d}"

    @property
    def days(self) -> int:
        return (self.end - self.start).days

    def sql(self, d: date) -> str:
        return f"DATE '{d.isoformat()}'"


def parse_window(text: str) -> Window:
    """'2025-01-01:2025-03-31' (inclusive end) -> Window(2025-01-01, 2025-04-01)."""
    a, b = text.split(":")
    return Window(date.fromisoformat(a), date.fromisoformat(b) + timedelta(days=1))


def _q(c: str) -> str:
    return '"' + c.replace('"', '""') + '"'


def _bool_num(col: str) -> str:
    # Flags may arrive as bool, 0/1, 'Y'/'N' or 'true'/'false' depending on the bank.
    return (f"CASE WHEN TRY_CAST({_q(col)} AS DOUBLE) IS NOT NULL THEN TRY_CAST({_q(col)} AS DOUBLE) "
            f"WHEN upper(CAST({_q(col)} AS VARCHAR)) IN ('Y','YES','TRUE','T') THEN 1.0 "
            f"WHEN upper(CAST({_q(col)} AS VARCHAR)) IN ('N','NO','FALSE','F') THEN 0.0 END")


class FeatureBuilder:
    def __init__(self, ctx: Ctx, history_days: int = 180, log: Callable[[str], None] = print):
        self.ctx = ctx
        self.history_days = history_days
        self.log = log
        self.skipped: dict[str, str] = {}
        self._prepared = False

    # ------------------------------------------------------------------ setup
    def prepare(self) -> None:
        """Views shared by all windows: clean transactions, accounts, flags."""
        if self._prepared:
            return
        ctx = self.ctx
        ctx.need("transactions", "mule_flags")
        tx_cols = set(ctx.columns("transactions"))
        bal = "TRY_CAST(balance_after AS DOUBLE)" if "balance_after" in tx_cols else "NULL::DOUBLE"
        prec = "lower(CAST(ts_precision AS VARCHAR))" if "ts_precision" in tx_cols else "NULL"
        sys_filter = ("AND NOT coalesce(TRY_CAST(is_system_entry AS BOOLEAN), false)"
                      if "is_system_entry" in tx_cols else "")
        ctx.con.execute(f"""
            CREATE OR REPLACE VIEW tx AS
            SELECT account_id, TRY_CAST(txn_ts AS TIMESTAMP) AS ts, TRY_CAST(amount AS DOUBLE) AS amount,
                   upper(CAST(dc AS VARCHAR)) AS dc, upper(coalesce(CAST(channel_std AS VARCHAR), '')) AS ch,
                   cp_identifier AS cp, {prec} AS prec, {bal} AS bal
            FROM v_transactions
            WHERE upper(CAST(status_std AS VARCHAR)) = 'SUCCESS' {sys_filter}
        """)
        ctx.con.execute("""
            CREATE OR REPLACE TEMP TABLE flags AS
            SELECT account_id, min(TRY_CAST(flag_date AS DATE)) AS flag_date
            FROM v_mule_flags WHERE account_id IS NOT NULL GROUP BY 1
        """)
        # Accounts: snapshot plus those opened after it (each as of its opening date).
        parts = []
        for role in ("accounts", "accounts_after"):
            if ctx.table(role) is not None:
                ctx.need(role)
                parts.append(f"SELECT * EXCLUDE (filename) FROM v_{role}")
        if parts:
            ctx.con.execute("CREATE OR REPLACE VIEW acc_all AS " + " UNION ALL BY NAME ".join(parts))
            ctx.con.execute("""CREATE OR REPLACE TEMP TABLE acc AS
                SELECT * FROM acc_all QUALIFY row_number() OVER (PARTITION BY account_id ORDER BY open_date) = 1""")
        self._prepared = True

    # ------------------------------------------------------------------ per window
    def build(self, w: Window, with_labels: bool, label_lag_days: int):
        """Build all feature groups for one window and return a pandas DataFrame."""
        self.prepare()
        con = self.ctx.con
        ws, we = w.sql(w.start), w.sql(w.end)
        hs = w.sql(w.start - timedelta(days=self.history_days))
        t0 = time.time()
        self.log(f"[{w.key}] slicing transactions {w.start - timedelta(days=self.history_days)} .. {w.end}")
        con.execute(f"CREATE OR REPLACE TEMP TABLE txw AS SELECT * FROM tx WHERE ts >= {hs} AND ts < {we}")
        con.execute(f"CREATE OR REPLACE TEMP TABLE prior_mules AS SELECT account_id FROM flags WHERE flag_date < {ws}")

        groups: list[tuple[str, Callable[[], None]]] = [
            ("window_flow", lambda: self._window_flow(w)),
            ("history", lambda: self._history(w)),
            ("account_static", lambda: self._account_static(w)),
            ("customer_identity", lambda: self._customer(w)),
            ("prior_labels", lambda: self._prior_labels(w)),
            ("graph_shared_cp", lambda: self._graph(w)),
            ("graph_layers", lambda: self._graph_layers(w)),
            ("device_session", lambda: self._device(w)),
        ]
        built: list[str] = []
        for name, fn in groups:
            t = time.time()
            try:
                fn()
                built.append(name)
                self.log(f"[{w.key}]   {name}: {time.time() - t:.0f}s")
            except MissingTable as exc:
                self.skipped[name] = f"missing table {exc}"
                self.log(f"[{w.key}]   {name}: skipped (missing {exc})")
            except Exception as exc:  # noqa: BLE001 - one group failing must not stop the run
                msg = f"{type(exc).__name__}: {str(exc).splitlines()[0][:300]}"
                self.skipped[name] = msg
                self.log(f"[{w.key}]   {name}: FAILED {msg}")
        if "window_flow" not in built:
            raise RuntimeError(f"window flow features failed for {w.key}: {self.skipped.get('window_flow')}")

        others = [g for g in built if g != "window_flow"]
        joins = " ".join(f"LEFT JOIN f_{g} USING (account_id)" for g in others)
        extra = "".join(f", f_{g}.* EXCLUDE (account_id)" for g in others)
        prior = f"coalesce((fl.flag_date < {ws})::INT, 0) AS prior_flagged"
        if with_labels:
            # Label: flagged during the window or within label_lag_days after it (flags arrive late).
            lag_end = w.sql(w.end + timedelta(days=label_lag_days))
            label = f", coalesce((fl.flag_date >= {ws} AND fl.flag_date < {lag_end})::INT, 0) AS label, {prior}"
        else:
            label = f", NULL::INT AS label, {prior}"
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE feat AS
            SELECT '{w.key}' AS window_key, f_window_flow.* EXCLUDE (_first_ts) {extra} {label}
            FROM f_window_flow {joins}
            LEFT JOIN flags fl USING (account_id)
        """)
        df = con.execute("SELECT * FROM feat").df()
        if df["account_id"].duplicated().any():
            raise RuntimeError(f"[{w.key}] a join multiplied rows: {df['account_id'].duplicated().sum()} duplicate accounts")
        self.log(f"[{w.key}] {len(df):,} accounts x {df.shape[1]} columns in {time.time() - t0:.0f}s")
        return df

    # ------------------------------------------------------------------ groups
    def _window_flow(self, w: Window) -> None:
        ws, L = w.sql(w.start), max(w.days, 1)
        cash = "(ch LIKE '%ATM%' OR ch LIKE '%CASH%' OR ch LIKE '%AEPS%')"
        self.ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_window_flow AS
            WITH x AS (SELECT * FROM txw WHERE ts >= {ws}),
            a AS (
              SELECT account_id,
                count(*) AS w_n_tx,
                count(*) FILTER (WHERE dc = 'C') AS w_n_cr,
                count(*) FILTER (WHERE dc = 'D') AS w_n_dr,
                sum(amount) FILTER (WHERE dc = 'C') AS w_sum_cr,
                sum(amount) FILTER (WHERE dc = 'D') AS w_sum_dr,
                max(amount) FILTER (WHERE dc = 'C') AS w_max_cr,
                median(amount) FILTER (WHERE dc = 'C') AS w_median_cr,
                count(DISTINCT ts::DATE) AS w_active_days,
                count(DISTINCT cp) FILTER (WHERE dc = 'C') AS w_cp_in,
                count(DISTINCT cp) FILTER (WHERE dc = 'D') AS w_cp_out,
                sum(amount) FILTER (WHERE dc = 'D' AND {cash}) AS w_cash_dr_amt,
                avg(CASE WHEN dc = 'C' THEN (ch LIKE '%UPI%')::INT END) AS w_upi_cr_share,
                avg(CASE WHEN dc = 'C' THEN (amount % 100 = 0)::INT END) AS w_round_cr_share,
                avg(CASE WHEN prec IN ('second', 'minute') THEN (hour(ts) >= 23 OR hour(ts) < 5)::INT END) AS w_night_share,
                avg(CASE WHEN bal IS NOT NULL THEN (bal < 100)::INT END) AS w_low_balance_share,
                min(ts) AS first_ts, max(ts) AS last_ts
              FROM x GROUP BY 1),
            d AS (
              SELECT account_id, ts::DATE AS day,
                     coalesce(sum(amount) FILTER (WHERE dc = 'C'), 0) AS cr,
                     coalesce(sum(amount) FILTER (WHERE dc = 'D'), 0) AS dr
              FROM x GROUP BY 1, 2),
            d2 AS (
              SELECT *, sum(dr) OVER (PARTITION BY account_id ORDER BY day
                        RANGE BETWEEN CURRENT ROW AND INTERVAL 1 DAY FOLLOWING) AS dr_2d
              FROM d),
            p AS (
              SELECT account_id,
                sum(least(cr, dr)) / nullif(sum(cr), 0) AS w_passthrough_1d,
                sum(least(cr, dr_2d)) / nullif(sum(cr), 0) AS w_passthrough_2d,
                max(cr) AS w_max_daily_cr,
                count(*) FILTER (WHERE cr > 0 AND dr >= 0.8 * cr) AS w_days_in_out_80
              FROM d2 GROUP BY 1)
            SELECT a.* EXCLUDE (first_ts, last_ts),
              a.w_sum_dr / nullif(a.w_sum_cr, 0) AS w_out_in_ratio,
              a.w_cash_dr_amt / nullif(a.w_sum_dr, 0) AS w_cash_dr_share,
              a.w_n_cr / nullif(a.w_cp_in, 0) AS w_cr_per_payer,
              a.w_sum_cr / {L} AS w_cr_per_day,
              a.w_active_days / {L} AS w_active_day_share,
              p.* EXCLUDE (account_id),
              a.first_ts AS _first_ts
            FROM a LEFT JOIN p USING (account_id)
        """)

    def _history(self, w: Window) -> None:
        ws, H, L = w.sql(w.start), self.history_days, max(w.days, 1)
        self.ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_history AS
            WITH h AS (
              SELECT account_id, count(*) AS h_n_tx, sum(amount) FILTER (WHERE dc = 'C') AS h_sum_cr,
                     sum(amount) FILTER (WHERE dc = 'D') AS h_sum_dr,
                     count(DISTINCT ts::DATE) AS h_active_days,
                     count(DISTINCT cp) FILTER (WHERE dc = 'C') AS h_cp_in, max(ts) AS h_last_ts
              FROM txw WHERE ts < {ws} GROUP BY 1),
            wcp AS (SELECT DISTINCT account_id, cp FROM txw WHERE ts >= {ws} AND dc = 'C' AND cp IS NOT NULL),
            hcp AS (SELECT DISTINCT account_id, cp FROM txw WHERE ts < {ws} AND dc = 'C' AND cp IS NOT NULL),
            newcp AS (
              SELECT wcp.account_id, avg((hcp.cp IS NULL)::INT) AS r_new_payer_share
              FROM wcp LEFT JOIN hcp USING (account_id, cp) GROUP BY 1)
            SELECT f.account_id, h.h_n_tx, h.h_sum_cr, h.h_sum_dr, h.h_active_days, h.h_cp_in,
              (h.h_n_tx IS NULL)::INT AS h_no_history,
              date_diff('day', h.h_last_ts, f._first_ts) AS r_dormant_days_before_window,
              (f.w_sum_cr / {L}) / (coalesce(h.h_sum_cr, 0) / {H} + 1) AS r_cr_per_day_vs_hist,
              (f.w_n_tx / {L}) / (coalesce(h.h_n_tx, 0) / {H} + 0.01) AS r_tx_per_day_vs_hist,
              f.w_cp_in / (coalesce(h.h_cp_in, 0) + 1) AS r_payers_vs_hist,
              newcp.r_new_payer_share
            FROM f_window_flow f LEFT JOIN h USING (account_id) LEFT JOIN newcp USING (account_id)
        """)

    def _account_static(self, w: Window) -> None:
        ctx = self.ctx
        if ctx.table("accounts") is None and ctx.table("accounts_after") is None:
            raise MissingTable("accounts")
        cols = {r[0] for r in ctx.con.execute("DESCRIBE acc").fetchall()} - LEAKY_ACCOUNT_COLS
        sel = [f"CAST({_q(c)} AS VARCHAR) AS s_{c}" for c in ACCOUNT_CATS if c in cols]
        sel += [f"{_bool_num(c)} AS s_{c}" for c in ACCOUNT_NUMS if c in cols]
        if "open_date" in cols:
            sel.append(f"date_diff('day', TRY_CAST(open_date AS DATE), {w.sql(w.start)}) AS s_account_age_days")
        if "sourced_by" in cols:
            # Mule rate of accounts sourced by the same agent / staff code, from flags before ws only.
            sel.append("src.s_sourced_by_prior_mule_rate, src.s_sourced_by_accounts")
        if "branch_id" in cols:
            sel.append("br.s_branch_prior_mule_rate")
        src = br = ""
        if "sourced_by" in cols:
            src = ("LEFT JOIN (SELECT sourced_by, count(*) AS s_sourced_by_accounts, "
                   "(count(pm.account_id) + 0.5) / (count(*) + 50.0) AS s_sourced_by_prior_mule_rate "
                   f"FROM acc LEFT JOIN prior_mules pm USING (account_id) "
                   f"WHERE TRY_CAST(open_date AS DATE) < {w.sql(w.start)} GROUP BY 1) src USING (sourced_by)")
        if "branch_id" in cols:
            br = ("LEFT JOIN (SELECT branch_id, (count(pm.account_id) + 0.5) / (count(*) + 100.0) AS s_branch_prior_mule_rate "
                  f"FROM acc LEFT JOIN prior_mules pm USING (account_id) "
                  f"WHERE TRY_CAST(open_date AS DATE) < {w.sql(w.start)} GROUP BY 1) br USING (branch_id)")
        ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_account_static AS
            SELECT account_id, {', '.join(sel)}
            FROM acc {src} {br}
            WHERE account_id IN (SELECT account_id FROM f_window_flow)
        """)

    def _customer(self, w: Window) -> None:
        ctx = self.ctx
        ctx.need("customers")
        ccols = set(ctx.columns("customers"))
        acols = {r[0] for r in ctx.con.execute("DESCRIBE acc").fetchall()}
        if "customer_id" not in acols:
            raise MissingTable("acc.customer_id")
        ws = w.sql(w.start)
        sel = [f"CAST(c.{_q(x)} AS VARCHAR) AS c_{x}" for x in CUSTOMER_CATS if x in ccols]
        sel += [f"{_bool_num(x).replace(_q(x), 'c.' + _q(x))} AS c_{x}" for x in CUSTOMER_NUMS if x in ccols]
        if "dob" in ccols:
            sel.append(f"date_diff('year', TRY_CAST(c.dob AS DATE), {ws}) AS c_age_years")
        if "relationship_start_date" in ccols:
            sel.append(f"date_diff('day', TRY_CAST(c.relationship_start_date AS DATE), {ws}) AS c_relationship_days")
        joins = []
        # Same person / phone / address behind several customer records, possibly at several banks.
        for col, short in (("pan_hash", "pan"), ("aadhaar_hash", "aadhaar"), ("mobile_hash", "mobile"),
                           ("address_token", "address")):
            if col in ccols:
                bank = ", count(DISTINCT bank_id) AS c_{0}_banks".format(short) if "bank_id" in ccols else ""
                joins.append(f"LEFT JOIN (SELECT {col}, count(*) AS c_{short}_records{bank} FROM v_customers "
                             f"WHERE {col} IS NOT NULL GROUP BY 1) {short}_ ON {short}_.{col} = c.{col}")
                sel.append(f"{short}_.c_{short}_records")
                if bank:
                    sel.append(f"{short}_.c_{short}_banks")
        # Other accounts of the same person (via PAN) already flagged before ws.
        person_flag = ""
        if "pan_hash" in ccols:
            person_flag = (
                "LEFT JOIN (SELECT c2.pan_hash, count(DISTINCT pm.account_id) AS c_same_pan_prior_mules "
                "FROM prior_mules pm JOIN acc a2 USING (account_id) JOIN v_customers c2 ON c2.customer_id = a2.customer_id "
                "WHERE c2.pan_hash IS NOT NULL GROUP BY 1) pf ON pf.pan_hash = c.pan_hash")
            sel.append("coalesce(pf.c_same_pan_prior_mules, 0) AS c_same_pan_prior_mules")
        ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_customer_identity AS
            SELECT a.account_id, {', '.join(sel)}
            FROM acc a JOIN (SELECT * EXCLUDE (filename) FROM v_customers) c ON c.customer_id = a.customer_id
            {' '.join(joins)}
            {person_flag}
            WHERE a.account_id IN (SELECT account_id FROM f_window_flow)
            QUALIFY row_number() OVER (PARTITION BY a.account_id ORDER BY c.customer_id) = 1
        """)

    def _prior_labels(self, w: Window) -> None:
        """Counts of label-like records dated strictly before the window start."""
        ctx, ws = self.ctx, w.sql(w.start)
        specs = [("alerts", "alert_date", "p_alerts"), ("liens", "marked_ts", "p_liens"),
                 ("complaints", "complaint_ts", "p_complaints"), ("negative_registry", "listed_ts", "p_negative_registry")]
        ctes, sel, joins = [], [], []
        for role, tcol, name in specs:
            if ctx.table(role) is None or tcol not in ctx.columns(role):
                continue
            ctx.need(role)
            ctes.append(f"{name} AS (SELECT account_id, count(*) AS {name} FROM v_{role} "
                        f"WHERE TRY_CAST({tcol} AS TIMESTAMP) < {ws} GROUP BY 1)")
            sel.append(f"coalesce({name}.{name}, 0) AS {name}")
            joins.append(f"LEFT JOIN {name} USING (account_id)")
        if not ctes:
            raise MissingTable("alerts/liens/complaints/negative_registry")
        ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_prior_labels AS
            WITH {', '.join(ctes)}
            SELECT f.account_id, {', '.join(sel)} FROM f_window_flow f {' '.join(joins)}
        """)

    def _graph(self, w: Window) -> None:
        """Counterparties shared with accounts already flagged before ws (2-hop links), hub-weighted.

        cp_identifier is masked as each bank records it, so links are within what a bank can see.
        Weight 1/degree keeps big merchants and aggregators (which everyone pays) from dominating.
        """
        self.ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_graph_shared_cp AS
            WITH e AS (SELECT DISTINCT account_id, cp, dc FROM txw WHERE cp IS NOT NULL),
            cps AS (
              SELECT cp, dc, count(DISTINCT account_id) AS deg,
                     count(DISTINCT account_id) FILTER (WHERE account_id IN (SELECT account_id FROM prior_mules)) AS n_mule
              FROM e GROUP BY 1, 2),
            j AS (
              SELECT e.account_id, e.dc,
                     (cps.n_mule - (e.account_id IN (SELECT account_id FROM prior_mules))::INT) AS n_mule_other, cps.deg
              FROM e JOIN cps USING (cp, dc))
            SELECT f.account_id,
              coalesce(sum(j.n_mule_other / j.deg) FILTER (WHERE j.dc = 'C'), 0) AS g_payers_shared_with_mules_w,
              coalesce(sum(j.n_mule_other / j.deg) FILTER (WHERE j.dc = 'D'), 0) AS g_payees_shared_with_mules_w,
              coalesce(count(*) FILTER (WHERE j.dc = 'D' AND j.n_mule_other > 0), 0) AS g_payees_shared_with_mules_n,
              coalesce(count(*) FILTER (WHERE j.dc = 'C' AND j.n_mule_other > 0), 0) AS g_payers_shared_with_mules_n
            FROM f_window_flow f LEFT JOIN j USING (account_id) GROUP BY 1
        """)

    def _graph_layers(self, w: Window) -> None:
        """Mule layers across banks: who received money from known mules, and from whom they did.

        Links an account to the accounts it pays through UPI IDs, not the masked cp_identifier:
          network (payer account -> payee_ref, per month) -> payee_registry (payee_ref -> UPI ID)
          -> S5 vpa_directory (UPI ID -> account), plus S5 payments_extract account-to-account rows.
        Seeds are accounts flagged before the window (known mules) and accounts whose UPI ID victims
        named in scam reports filed before the window ends. Layer 1 = accounts paid by a seed in the
        window, layer 2 = paid by layer 1, and so on until no new account is reached (the end of the
        chain; LAYER_MAX_HOPS is only a safety cap). Money that reaches a merchant or
        a busy hub (>= HUB_MIN_PAYERS payers in the window) stops there: one supermarket must not pull in
        everyone who shops at it. The same hub rule as the app's live ring view.

        Accounts with no UPI ID in vpa_directory get NULL for the inflow features (unknown, not zero).
        """
        ctx, ws, we = self.ctx, w.sql(w.start), w.sql(w.end)
        ctx.need("network", "payee_registry", "s5_vpa_directory")
        con = ctx.con
        m0, m1 = _network_month(w.start), _network_month(w.end)
        vcols = set(ctx.columns("s5_vpa_directory"))
        v_created = (f"AND (created_date IS NULL OR TRY_CAST(created_date AS DATE) < {we})"
                     if "created_date" in vcols else "")
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE l_vpa AS
            SELECT DISTINCT lower(trim(vpa)) AS vpa, account_id FROM v_s5_vpa_directory
            WHERE vpa IS NOT NULL AND account_id IS NOT NULL AND trim(vpa) <> '' {v_created}
        """)
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE l_edge AS
            WITH reg AS (SELECT payee_ref, any_value(lower(trim(payee_identifier))) AS vpa,
                                any_value(lower(CAST(payee_type AS VARCHAR))) AS ptype
                         FROM v_payee_registry WHERE coalesce(trim(payee_identifier), '') <> '' GROUP BY 1)
            SELECT n.account_id AS src, reg.vpa, any_value(reg.ptype) AS ptype,
                   sum(TRY_CAST(n.amount AS DOUBLE)) AS amt, sum(TRY_CAST(n.n_txn AS BIGINT)) AS n
            FROM v_network n JOIN reg USING (payee_ref)
            WHERE TRY_CAST(n.month AS INTEGER) >= {m0} AND TRY_CAST(n.month AS INTEGER) < {m1}
            GROUP BY 1, 2
        """)
        # Payee hubs: many payers in the window, or a merchant.
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE l_vpa_deg AS
            SELECT vpa, count(DISTINCT src) AS deg, bool_or(ptype = 'merchant') AS merchant
            FROM l_edge GROUP BY 1
        """)
        ae_parts = ["SELECT e.src, v.account_id AS dst, e.amt FROM l_edge e JOIN l_vpa v USING (vpa)"]
        if ctx.table("s5_payments_extract") is not None:
            pcols = set(ctx.columns("s5_payments_extract"))
            if {"account_id", "counterparty_account_id", "direction", "ts", "amount"} <= pcols:
                ctx.need("s5_payments_extract")
                dr = "upper(CAST(direction AS VARCHAR))"
                ae_parts.append(f"""
                    SELECT CASE WHEN {dr} LIKE 'C%' OR {dr} IN ('IN', 'INWARD', 'RECEIVED') THEN counterparty_account_id ELSE account_id END,
                           CASE WHEN {dr} LIKE 'C%' OR {dr} IN ('IN', 'INWARD', 'RECEIVED') THEN account_id ELSE counterparty_account_id END,
                           TRY_CAST(amount AS DOUBLE)
                    FROM v_s5_payments_extract
                    WHERE counterparty_account_id IS NOT NULL AND account_id IS NOT NULL
                      AND TRY_CAST(ts AS TIMESTAMP) >= {ws} AND TRY_CAST(ts AS TIMESTAMP) < {we}""")
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE l_ae AS
            SELECT src, dst, sum(amt) AS amt FROM ({' UNION ALL '.join(ae_parts)})
            WHERE src IS NOT NULL AND dst IS NOT NULL AND src <> dst GROUP BY 1, 2
        """)
        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE l_acct_hub AS
            SELECT v.account_id, max(d.deg) AS deg, bool_or(d.merchant) AS merchant,
                   (max(d.deg) >= {HUB_MIN_PAYERS} OR bool_or(d.merchant)) AS hub
            FROM l_vpa v JOIN l_vpa_deg d USING (vpa) GROUP BY 1
        """)

        # Seeds: known mules + accounts whose UPI ID victims reported before the window ends.
        reported = "SELECT NULL::VARCHAR AS account_id, 0 AS n WHERE false"
        if ctx.table("s5_scam_reports") is not None and {"suspect_vpa", "report_ts"} <= set(ctx.columns("s5_scam_reports")):
            ctx.need("s5_scam_reports")
            reported = f"""SELECT v.account_id, count(*) AS n FROM v_s5_scam_reports r
                JOIN l_vpa v ON v.vpa = lower(trim(r.suspect_vpa))
                WHERE TRY_CAST(r.report_ts AS TIMESTAMP) < {we} GROUP BY 1"""
        con.execute(f"CREATE OR REPLACE TEMP TABLE l_reported AS {reported}")
        con.execute("""CREATE OR REPLACE TEMP TABLE l_seed AS
            SELECT account_id FROM prior_mules UNION SELECT account_id FROM l_reported""")

        # Layers downstream of the seeds, not expanded through hubs.
        con.execute("""CREATE OR REPLACE TEMP TABLE l_layer AS
            SELECT account_id, 0 AS layer FROM l_seed""")
        # Follow the money layer by layer until the chain ends (no new account is reached).
        deepest = 0
        for k in range(1, LAYER_MAX_HOPS + 1):
            con.execute(f"""
                INSERT INTO l_layer
                SELECT DISTINCT ae.dst, {k} FROM l_ae ae
                JOIN l_layer prev ON prev.account_id = ae.src AND prev.layer = {k - 1}
                LEFT JOIN l_acct_hub h ON h.account_id = ae.dst
                WHERE ae.dst NOT IN (SELECT account_id FROM l_layer) AND NOT coalesce(h.hub, false)
            """)
            if con.execute(f"SELECT count(*) FROM l_layer WHERE layer = {k}").fetchone()[0] == 0:
                break
            deepest = k

        con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_graph_layers AS
            WITH has_vpa AS (SELECT DISTINCT account_id FROM l_vpa),
            lay AS (SELECT account_id, min(layer) AS layer FROM l_layer GROUP BY 1),
            -- money in from seeds / from the previous layer
            inflow AS (
              SELECT ae.dst AS account_id,
                     sum(ae.amt) AS in_amt,
                     sum(ae.amt) FILTER (WHERE ae.src IN (SELECT account_id FROM l_seed)) AS in_seed_amt,
                     count(DISTINCT ae.src) FILTER (WHERE ae.src IN (SELECT account_id FROM l_seed)) AS in_seed_n,
                     count(DISTINCT ae.src) FILTER (WHERE ae.src IN (SELECT account_id FROM prior_mules)) AS in_known_mule_n,
                     sum(ae.amt) FILTER (WHERE ls.layer IS NOT NULL) AS in_layer_amt
              FROM l_ae ae LEFT JOIN lay ls ON ls.account_id = ae.src GROUP BY 1),
            outflow AS (
              SELECT ae.src AS account_id,
                     sum(ae.amt) FILTER (WHERE ae.dst IN (SELECT account_id FROM l_seed)) AS out_seed_amt,
                     count(DISTINCT ae.dst) FILTER (WHERE ae.dst IN (SELECT account_id FROM l_seed)) AS out_seed_n
              FROM l_ae ae GROUP BY 1),
            -- payees (UPI IDs) shared with seeds, across banks, weighted by 1/payers
            seed_payee AS (SELECT e.vpa, count(DISTINCT e.src) AS n_seed FROM l_edge e
                           WHERE e.src IN (SELECT account_id FROM l_seed) GROUP BY 1),
            spend AS (
              SELECT e.src AS account_id, sum(e.amt) AS out_amt,
                     coalesce(sum(e.amt) FILTER (WHERE d.merchant), 0) / nullif(sum(e.amt), 0) AS merchant_share,
                     avg(d.deg) AS payee_mean_payers,
                     sum((coalesce(sp.n_seed, 0) - (e.src IN (SELECT account_id FROM l_seed))::INT) / d.deg)
                       AS payees_shared_with_seeds_w
              FROM l_edge e JOIN l_vpa_deg d USING (vpa) LEFT JOIN seed_payee sp USING (vpa) GROUP BY 1)
            SELECT f.account_id,
              (hv.account_id IS NOT NULL)::INT AS l_has_upi_id,
              lay.layer AS l_layer,
              CASE WHEN hv.account_id IS NULL THEN NULL ELSE coalesce(i.in_seed_amt, 0) END AS l_in_from_seeds_amt,
              CASE WHEN hv.account_id IS NULL THEN NULL ELSE coalesce(i.in_seed_n, 0) END AS l_in_from_seeds_n,
              CASE WHEN hv.account_id IS NULL THEN NULL ELSE coalesce(i.in_known_mule_n, 0) END AS l_in_from_known_mules_n,
              CASE WHEN hv.account_id IS NULL THEN NULL ELSE coalesce(i.in_layer_amt, 0) / nullif(i.in_amt, 0) END AS l_in_from_layers_share,
              coalesce(o.out_seed_amt, 0) AS l_out_to_seeds_amt,
              coalesce(o.out_seed_n, 0) AS l_out_to_seeds_n,
              coalesce(o.out_seed_amt, 0) / nullif(sp.out_amt, 0) AS l_out_to_seeds_share,
              sp.payees_shared_with_seeds_w AS l_payees_shared_with_seeds_w,
              sp.merchant_share AS l_spend_merchant_share,
              sp.payee_mean_payers AS l_payee_mean_payers,
              CASE WHEN hv.account_id IS NULL THEN NULL ELSE coalesce(rp.n, 0) END AS l_reported_by_victims,
              h.deg AS l_own_upi_payers,
              h.merchant::INT AS l_own_upi_merchant
            FROM f_window_flow f
            LEFT JOIN has_vpa hv USING (account_id)
            LEFT JOIN lay USING (account_id)
            LEFT JOIN inflow i USING (account_id)
            LEFT JOIN outflow o USING (account_id)
            LEFT JOIN spend sp USING (account_id)
            LEFT JOIN l_reported rp USING (account_id)
            LEFT JOIN l_acct_hub h USING (account_id)
        """)
        stats = con.execute("""SELECT count(*) AS edges, (SELECT count(*) FROM l_ae) AS acct_edges,
            (SELECT count(*) FROM l_seed) AS seeds, (SELECT count(*) FROM l_reported) AS reported,
            (SELECT count(*) FILTER (WHERE layer > 0) FROM l_layer) AS layered,
            (SELECT avg(l_has_upi_id) FROM f_graph_layers) AS upi_coverage FROM l_edge""").fetchone()
        self.log(f"[{w.key}]   layers: {stats[0]:,} payer->UPI edges, {stats[1]:,} account->account edges, "
                 f"{stats[2]:,} seeds ({stats[3]:,} reported by victims), {stats[4]:,} accounts in layers 1-{deepest} (chain end), "
                 f"UPI ID known for {100 * (stats[5] or 0):.1f}% of accounts")

    def _device(self, w: Window) -> None:
        ctx, ws, we = self.ctx, w.sql(w.start), w.sql(w.end)
        parts, sel = [], []
        if ctx.table("bindings") is not None:
            ctx.need("bindings")
            parts.append(f"""dev AS (
                SELECT b.account_id, count(DISTINCT b.device_id) AS d_devices,
                       max(dd.deg) AS d_max_customers_per_device,
                       count(*) FILTER (WHERE TRY_CAST(b.bind_ts AS TIMESTAMP) >= {ws} - INTERVAL 90 DAY) AS d_recent_bindings
                FROM v_bindings b
                JOIN (SELECT device_id, count(DISTINCT customer_id) AS deg FROM v_bindings
                      WHERE TRY_CAST(bind_ts AS TIMESTAMP) < {we} GROUP BY 1) dd USING (device_id)
                WHERE TRY_CAST(b.bind_ts AS TIMESTAMP) < {we} GROUP BY 1)""")
            sel += ["dev.d_devices", "dev.d_max_customers_per_device", "dev.d_recent_bindings"]
        if ctx.table("sessions") is not None:
            ctx.need("sessions")
            scols = set(ctx.columns("sessions"))
            agg = ["count(*) AS d_sessions"]
            for col in ("active_call_flag", "screen_share_flag", "new_payee_added"):
                if col in scols:
                    agg.append(f"avg({_bool_num(col)}) AS d_{col}_share")
            if "device_id" in scols:
                agg.append("count(DISTINCT device_id) AS d_session_devices")
            parts.append(f"""ses AS (SELECT account_id, {', '.join(agg)} FROM v_sessions
                WHERE TRY_CAST(start_ts AS TIMESTAMP) >= {ws} AND TRY_CAST(start_ts AS TIMESTAMP) < {we} GROUP BY 1)""")
            sel += ["ses." + a.rsplit(" AS ", 1)[1] for a in agg]
        if ctx.table("mobile_changes") is not None and ctx.table("accounts") is not None:
            ctx.need("mobile_changes")
            parts.append(f"""mob AS (SELECT a.account_id, count(*) AS d_mobile_changes_90d FROM v_mobile_changes m
                JOIN acc a ON a.customer_id = m.customer_id
                WHERE TRY_CAST(m.change_ts AS TIMESTAMP) >= {ws} - INTERVAL 90 DAY AND TRY_CAST(m.change_ts AS TIMESTAMP) < {we}
                GROUP BY 1)""")
            sel.append("coalesce(mob.d_mobile_changes_90d, 0) AS d_mobile_changes_90d")
        if not parts:
            raise MissingTable("bindings/sessions")
        joins = " ".join(f"LEFT JOIN {p.split(' AS (')[0].strip()} USING (account_id)" for p in parts)
        ctx.con.execute(f"""
            CREATE OR REPLACE TEMP TABLE f_device_session AS
            WITH {', '.join(parts)}
            SELECT f.account_id, {', '.join(sel)} FROM f_window_flow f {joins}
        """)
