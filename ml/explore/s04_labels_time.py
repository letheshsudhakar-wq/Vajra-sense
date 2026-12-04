"""Stage 1d - Labels, time boundaries and leakage risks.

"For every modelling task, clearly establish the prediction point."
This script measures how the labels behave in time and which fields would leak.

    python ml/explore/s04_labels_time.py --mode lite
    python ml/explore/s04_labels_time.py --mode full

Sections:
  A. Time coverage of transactions (per bank and month, timestamp precision)
  B. Labels: base rates, flag dates, sources, fraud report lag
  C. How the label sources overlap (mule flags, negative registry, liens, alerts, complaints)
  D. Leakage checks on snapshot fields (status, lien_amount as of 2025-09-30)
  E. Label timing: activity of flagged accounts before vs after their flag date
  F. Early signal probe WITH counterexamples (flagged vs a random unflagged control group)
"""

from __future__ import annotations

from common import Ctx, Report, base_parser, main_guard

TRAIN_END = "DATE '2025-09-30'"
EVAL_START = "DATE '2025-10-01'"
PROBE_START = "DATE '2025-04-01'"  # last 6 months of the training period
CONTROL_SIZE = 20_000


def main() -> None:
    p = base_parser(__doc__)
    p.add_argument("--control-size", type=int, default=CONTROL_SIZE)
    args = p.parse_args()
    ctx = Ctx(args)
    rep = Report(ctx, "04_labels_time", "Stage 1d - Labels, time and leakage")
    n = ctx.need
    C = rep.check

    # ------------------------------------------------------------ A. time
    rep.h("A. Time coverage")
    C("ts_parse", "Does txn_ts parse as a timestamp, by bank and precision? (sample)",
      lambda: n("transactions_sample") +
      "SELECT bank_id, ts_precision, count(*) AS n, "
      "avg(CASE WHEN TRY_CAST(txn_ts AS TIMESTAMP) IS NULL THEN 1 ELSE 0 END) AS share_unparsed, "
      "min(TRY_CAST(txn_ts AS TIMESTAMP)) AS first_ts, max(TRY_CAST(txn_ts AS TIMESTAMP)) AS last_ts "
      "FROM v_transactions_sample GROUP BY ALL ORDER BY bank_id, n DESC",
      hint="Date-only precision means intra-day features (hold time, night share) are not comparable across banks.")
    C("tx_month_bank", "Transactions per bank per month (gaps or jumps = recording changes, not behaviour)",
      lambda: n("transactions") +
      "SELECT bank_id, strftime(date_trunc('month', TRY_CAST(txn_ts AS TIMESTAMP)), '%Y-%m') AS month, count(*) AS n "
      "FROM v_transactions GROUP BY ALL ORDER BY bank_id, month", max_rows=150)
    C("status_dc", "status_std x dc by bank (sample)",
      lambda: n("transactions_sample") +
      "SELECT bank_id, status_std, dc, count(*) AS n FROM v_transactions_sample GROUP BY ALL ORDER BY bank_id, n DESC",
      max_rows=100, hint="Failed and reversed rows must be excluded or netted before computing flow features.")
    C("system_entries", "System-generated entries (charges, interest) by channel (sample)",
      lambda: n("transactions_sample") +
      "SELECT is_system_entry, channel_std, count(*) AS n FROM v_transactions_sample GROUP BY ALL ORDER BY n DESC LIMIT 40")

    # ------------------------------------------------------------ B. labels
    rep.h("B. Labels")
    C("flags_bank", "Mule flags per bank, with the base rate against accounts in the snapshot",
      lambda: n("mule_flags", "accounts") +
      f"WITH f AS (SELECT DISTINCT account_id FROM v_mule_flags), a AS (SELECT bank_id, account_id FROM v_accounts) "
      "SELECT a.bank_id, count(*) AS accounts, count(f.account_id) AS flagged, "
      "round(100.0 * count(f.account_id) / count(*), 3) AS flagged_pct "
      "FROM a LEFT JOIN f USING (account_id) GROUP BY 1 ORDER BY 1",
      hint="This is the positive rate the model sees. Average precision of a random ranking equals it.")
    C("flags_source", "Mule flag sources",
      lambda: n("mule_flags") + "SELECT source, count(*) n FROM v_mule_flags GROUP BY 1 ORDER BY n DESC")
    C("flags_month", "Mule flags per month (flag_date)",
      lambda: n("mule_flags") +
      "SELECT strftime(date_trunc('month', TRY_CAST(flag_date AS DATE)), '%Y-%m') AS month, count(*) AS flags "
      "FROM v_mule_flags GROUP BY 1 ORDER BY 1", max_rows=40)
    C("flags_multi", "Accounts flagged more than once",
      lambda: n("mule_flags") + "SELECT k AS flags_per_account, count(*) AS accounts FROM "
      "(SELECT account_id, count(*) k FROM v_mule_flags GROUP BY 1) GROUP BY 1 ORDER BY 1")
    C("fraud_report_lag", "Fraud reports: lag between the payment and the report (days)",
      lambda: n("fraud_reported", "transactions") +
      "WITH j AS (SELECT date_diff('day', TRY_CAST(t.txn_ts AS TIMESTAMP)::DATE, TRY_CAST(f.report_date AS DATE)) AS lag "
      "FROM v_fraud_reported f JOIN v_transactions t USING (txn_id) WHERE t.dc = 'D') "
      "SELECT count(*) AS n, min(lag) AS min_days, quantile_cont(lag, 0.5) AS p50, quantile_cont(lag, 0.9) AS p90, "
      "quantile_cont(lag, 0.99) AS p99, max(lag) AS max_days, avg(CASE WHEN lag < 0 THEN 1 ELSE 0 END) AS share_negative FROM j",
      hint="Payments late in the training period are under-reported because their reports arrive after 2025-09-30. "
           "Treat recent unlabelled payments as unknown, not genuine.")
    C("fraud_month", "Reported fraud payments per transaction month (look for the drop at the end)",
      lambda: n("fraud_reported", "transactions") +
      "SELECT strftime(date_trunc('month', TRY_CAST(t.txn_ts AS TIMESTAMP)), '%Y-%m') AS txn_month, count(*) AS reported "
      "FROM v_fraud_reported f JOIN v_transactions t USING (txn_id) GROUP BY 1 ORDER BY 1", max_rows=40)
    C("fraud_channel", "Reported fraud payments by channel",
      lambda: n("fraud_reported", "transactions") +
      "SELECT t.channel_std, count(*) AS n, round(avg(t.amount), 0) AS avg_amount, quantile_cont(t.amount, 0.5) AS median_amount "
      "FROM v_fraud_reported f JOIN v_transactions t USING (txn_id) GROUP BY 1 ORDER BY n DESC")
    C("alert_status", "Alerts: status and investigation outcome",
      lambda: n("alerts") + "SELECT source, investigated, status, count(*) AS n FROM v_alerts GROUP BY ALL ORDER BY n DESC LIMIT 40")
    C("alert_reason", "Alert reasons",
      lambda: n("alerts") + "SELECT reason, count(*) AS n FROM v_alerts GROUP BY 1 ORDER BY n DESC LIMIT 40")
    C("lien_types", "Liens: type, authority, release reason",
      lambda: n("liens") + "SELECT lien_type, authority, release_reason, count(*) AS n FROM v_liens GROUP BY ALL ORDER BY n DESC LIMIT 40")
    C("negative_registry_time", "negative_registry: listing dates vs the training cut-off",
      lambda: n("negative_registry") +
      f"SELECT source, count(*) AS n, min(TRY_CAST(listed_ts AS TIMESTAMP)) AS first_listed, "
      f"max(TRY_CAST(listed_ts AS TIMESTAMP)) AS last_listed, "
      f"avg(CASE WHEN TRY_CAST(listed_ts AS TIMESTAMP)::DATE > {TRAIN_END} THEN 1 ELSE 0 END) AS share_after_cutoff "
      "FROM v_negative_registry GROUP BY 1 ORDER BY n DESC",
      hint="Entries listed after 2025-09-30 must not be used as features for anything dated before their listing.")

    # ------------------------------------------------------------ C. overlap
    rep.h("C. How the label sources overlap")
    C("overlap", "Accounts by combination of evidence (1 = present)",
      lambda: n("mule_flags", "negative_registry", "liens", "alerts", "complaints") +
      "WITH ids AS (SELECT account_id FROM v_mule_flags UNION SELECT account_id FROM v_negative_registry "
      "UNION SELECT account_id FROM v_liens UNION SELECT account_id FROM v_alerts UNION SELECT account_id FROM v_complaints), "
      "x AS (SELECT account_id, "
      "(account_id IN (SELECT account_id FROM v_mule_flags))::INT AS mule_flag, "
      "(account_id IN (SELECT account_id FROM v_negative_registry))::INT AS negative_registry, "
      "(account_id IN (SELECT account_id FROM v_liens))::INT AS lien, "
      "(account_id IN (SELECT account_id FROM v_alerts))::INT AS alert, "
      "(account_id IN (SELECT account_id FROM v_complaints))::INT AS complaint FROM ids WHERE account_id IS NOT NULL) "
      "SELECT mule_flag, negative_registry, lien, alert, complaint, count(*) AS accounts FROM x GROUP BY ALL ORDER BY accounts DESC",
      max_rows=40,
      hint="Complaints are often filed by victims about their own account, and liens can hit innocent receivers. "
           "Decide per source whether it is a positive label, a weak label, or only a feature.")
    C("lien_vs_flag", "For flagged accounts: was the first lien marked before or after the flag?",
      lambda: n("mule_flags", "liens") +
      "WITH f AS (SELECT account_id, min(TRY_CAST(flag_date AS DATE)) fd FROM v_mule_flags GROUP BY 1), "
      "l AS (SELECT account_id, min(TRY_CAST(marked_ts AS TIMESTAMP))::DATE ld FROM v_liens GROUP BY 1) "
      "SELECT CASE WHEN l.ld IS NULL THEN 'no lien' WHEN l.ld < f.fd THEN 'lien before flag' "
      "WHEN l.ld = f.fd THEN 'same day' ELSE 'lien after flag' END AS timing, count(*) AS accounts, "
      "quantile_cont(date_diff('day', f.fd, l.ld), 0.5) AS median_days_flag_to_lien "
      "FROM f LEFT JOIN l USING (account_id) GROUP BY 1 ORDER BY accounts DESC")

    # ------------------------------------------------------------ D. leakage
    rep.h("D. Leakage checks on snapshot fields (snapshot = state on 2025-09-30)")
    C("leak_status", "Account status in the snapshot: flagged vs not flagged",
      lambda: n("mule_flags", "accounts") +
      "WITH f AS (SELECT DISTINCT account_id FROM v_mule_flags) "
      "SELECT a.status, a.status_code_raw, count(*) AS accounts, "
      "sum(CASE WHEN f.account_id IS NOT NULL THEN 1 ELSE 0 END) AS flagged, "
      "round(100.0 * sum(CASE WHEN f.account_id IS NOT NULL THEN 1 ELSE 0 END) / count(*), 2) AS flagged_pct "
      "FROM v_accounts a LEFT JOIN f USING (account_id) GROUP BY ALL ORDER BY accounts DESC LIMIT 40",
      hint="A status like frozen/debit-freeze with a very high flagged % is the bank's reaction to the flag. "
           "Using it as a feature is leakage for the training period and useless for new mules.")
    C("leak_lien_amount", "Snapshot lien_amount > 0: flagged vs not flagged",
      lambda: n("mule_flags", "accounts") +
      "WITH f AS (SELECT DISTINCT account_id FROM v_mule_flags) "
      "SELECT (coalesce(TRY_CAST(a.lien_amount AS DOUBLE), 0) > 0) AS has_lien_amount, count(*) AS accounts, "
      "round(100.0 * sum(CASE WHEN f.account_id IS NOT NULL THEN 1 ELSE 0 END) / count(*), 2) AS flagged_pct "
      "FROM v_accounts a LEFT JOIN f USING (account_id) GROUP BY 1")
    C("leak_close", "Closed accounts (close_date set): flagged vs not flagged",
      lambda: n("mule_flags", "accounts") +
      "WITH f AS (SELECT DISTINCT account_id FROM v_mule_flags) "
      "SELECT (a.close_date IS NOT NULL) AS closed, count(*) AS accounts, "
      "round(100.0 * sum(CASE WHEN f.account_id IS NOT NULL THEN 1 ELSE 0 END) / count(*), 2) AS flagged_pct "
      "FROM v_accounts a LEFT JOIN f USING (account_id) GROUP BY 1")

    # ------------------------------------------------------------ E/F focus set
    rep.h("E. Label timing around the flag date")
    focus_ok = True
    try:
        n("mule_flags", "accounts", "transactions")
        ctx.con.execute(
            "CREATE OR REPLACE TEMP TABLE focus AS "
            "SELECT account_id, min(TRY_CAST(flag_date AS DATE)) AS flag_date, 1 AS flagged FROM v_mule_flags GROUP BY 1 "
            "UNION ALL SELECT account_id, NULL, 0 FROM ("
            "  SELECT account_id FROM v_accounts WHERE account_id NOT IN (SELECT account_id FROM v_mule_flags) "
            f"  ORDER BY hash(account_id) LIMIT {int(args.control_size)})")
        print("  building focus transactions (one scan of transactions)...", flush=True)
        ctx.con.execute(
            "CREATE OR REPLACE TEMP TABLE tx_focus AS "
            "SELECT t.account_id, TRY_CAST(t.txn_ts AS TIMESTAMP) AS ts, t.amount, t.dc, t.channel_std, t.status_std, "
            "t.cp_identifier, t.ts_precision, f.flagged, f.flag_date "
            "FROM v_transactions t JOIN focus f USING (account_id)")
        rep.p(f"_focus set: {ctx.q1('SELECT count(*) FROM focus WHERE flagged = 1'):,} flagged accounts + "
              f"{ctx.q1('SELECT count(*) FROM focus WHERE flagged = 0'):,} random unflagged accounts; "
              f"{ctx.q1('SELECT count(*) FROM tx_focus'):,} of their transactions_")
    except Exception as exc:  # noqa: BLE001
        focus_ok = False
        rep.p(f"_focus set not built: {type(exc).__name__}: {str(exc)[:300]}_")

    if focus_ok:
        C("flag_vs_activity", "Days from first / last successful transaction to the flag date (flagged accounts)",
          "WITH a AS (SELECT account_id, flag_date, min(ts)::DATE first_tx, max(ts)::DATE last_tx, "
          "sum(CASE WHEN ts::DATE > flag_date THEN 1 ELSE 0 END) AS tx_after_flag "
          "FROM tx_focus WHERE flagged = 1 AND status_std ILIKE 'success%' GROUP BY 1, 2) "
          "SELECT count(*) AS accounts, "
          "quantile_cont(date_diff('day', first_tx, flag_date), 0.5) AS median_days_first_tx_to_flag, "
          "quantile_cont(date_diff('day', last_tx, flag_date), 0.5) AS median_days_last_tx_to_flag, "
          "avg(CASE WHEN tx_after_flag > 0 THEN 1 ELSE 0 END) AS share_active_after_flag, "
          "quantile_cont(tx_after_flag, 0.5) AS median_tx_after_flag FROM a",
          hint="If mules keep transacting long after the flag, the flag is late and the label is about past behaviour.")
        C("around_flag", "Average daily inflow / outflow of flagged accounts, by week relative to the flag",
          "SELECT floor(date_diff('day', flag_date, ts::DATE) / 7.0)::INT AS week_rel_flag, "
          "count(DISTINCT account_id) AS accounts, "
          "round(sum(CASE WHEN dc = 'C' THEN amount ELSE 0 END) / count(DISTINCT account_id) / 7, 0) AS avg_daily_in, "
          "round(sum(CASE WHEN dc = 'D' THEN amount ELSE 0 END) / count(DISTINCT account_id) / 7, 0) AS avg_daily_out "
          "FROM tx_focus WHERE flagged = 1 AND status_std ILIKE 'success%' "
          "AND date_diff('day', flag_date, ts::DATE) BETWEEN -84 AND 55 GROUP BY 1 ORDER BY 1",
          hint="Where the burst sits relative to the flag tells you how late flags are, and which window to "
               "compute features over for the evaluation (activity in the scored window counts).")

        rep.h("F. Early signal probe, with counterexamples (window 2025-04-01 .. 2025-09-30)")
        rep.p("Not features yet: a sanity check that simple flow signals separate flagged accounts, and how many "
              "unflagged accounts look the same. Flagged accounts are all flagged accounts; control is a random sample.")
        ctx.con.execute(
            "CREATE OR REPLACE TEMP TABLE probe AS "
            "WITH d AS (SELECT account_id, flagged, ts::DATE AS day, "
            " sum(CASE WHEN dc = 'C' THEN amount ELSE 0 END) cr, sum(CASE WHEN dc = 'D' THEN amount ELSE 0 END) dr, "
            " count(DISTINCT CASE WHEN dc = 'C' THEN cp_identifier END) cp_in_day, "
            " sum(CASE WHEN dc = 'D' AND (channel_std ILIKE '%atm%' OR channel_std ILIKE '%cash%') THEN amount ELSE 0 END) cash_out, "
            " sum(CASE WHEN extract(hour FROM ts) >= 23 OR extract(hour FROM ts) < 5 THEN 1 ELSE 0 END) night_n, count(*) n "
            f" FROM tx_focus WHERE status_std ILIKE 'success%' AND ts >= {PROBE_START} AND ts < {EVAL_START} GROUP BY 1, 2, 3) "
            "SELECT account_id, flagged, count(*) AS active_days, sum(n) AS n_tx, sum(cr) AS total_in, "
            " CASE WHEN sum(cr) > 0 THEN sum(least(cr, dr)) / sum(cr) END AS same_day_passthrough, "
            " CASE WHEN sum(dr) > 0 THEN sum(cash_out) / sum(dr) END AS cash_out_share, "
            " sum(night_n) / sum(n) AS night_share, max(cp_in_day) AS max_inbound_cp_per_day "
            "FROM d GROUP BY 1, 2")
        for col in ("active_days", "n_tx", "total_in", "same_day_passthrough", "cash_out_share",
                    "night_share", "max_inbound_cp_per_day"):
            C(f"probe_{col}", f"`{col}`: flagged vs control",
              f"SELECT flagged, count({col}) AS accounts, quantile_cont({col}, 0.1) AS p10, "
              f"quantile_cont({col}, 0.5) AS p50, quantile_cont({col}, 0.9) AS p90 FROM probe GROUP BY 1 ORDER BY 1")
        C("probe_counterexamples", "Counterexamples: unflagged accounts that look like mules on these signals",
          lambda: n("accounts") +
          "SELECT a.product_family, a.scheme_type, count(*) AS control_accounts_looking_like_mules "
          "FROM probe p JOIN v_accounts a USING (account_id) "
          "WHERE p.flagged = 0 AND p.same_day_passthrough >= 0.8 AND p.total_in >= 50000 "
          "GROUP BY ALL ORDER BY 3 DESC LIMIT 20",
          hint="Merchants, aggregators, salary pass-through and business current accounts also move money on "
               "the same day. Pass-through alone is not evidence; compare against the account's own history and type. "
               "Some of these may also be unlabelled mules - labels are incomplete.")
        C("probe_lift", "Share flagged among probe accounts by pass-through band (flagged are over-sampled here)",
          "SELECT CASE WHEN same_day_passthrough IS NULL THEN 'no inflow' WHEN same_day_passthrough < 0.2 THEN '<0.2' "
          "WHEN same_day_passthrough < 0.5 THEN '0.2-0.5' WHEN same_day_passthrough < 0.8 THEN '0.5-0.8' ELSE '>=0.8' END AS band, "
          "count(*) AS accounts, round(100.0 * avg(flagged), 1) AS flagged_pct FROM probe GROUP BY 1 ORDER BY 1")

    rep.save()


if __name__ == "__main__":
    main_guard(main)
