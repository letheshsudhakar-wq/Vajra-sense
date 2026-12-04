"""Stage 1c - Keys, join cardinality and coverage.

"A technically valid join can still multiply records and silently corrupt your features."
Every check here answers one question about a key or a join, with the numbers.

    python ml/explore/s03_keys_joins.py --mode lite
    python ml/explore/s03_keys_joins.py --mode full

In full mode the duplicate-txn check runs on a random subset of transaction files
(--sample-rows); every other transaction check is a semi-join against the full table.
"""

from __future__ import annotations

from common import Ctx, Report, base_parser, main_guard


def main() -> None:
    args = base_parser(__doc__).parse_args()
    ctx = Ctx(args)
    rep = Report(ctx, "03_keys_joins", "Stage 1c - Keys, joins and coverage")
    n = ctx.need
    C = rep.check

    # ------------------------------------------------------------------ keys
    rep.h("1. Is each key really unique?")
    C("uniq_accounts", "account_id in accounts_snapshot",
      lambda: n("accounts") + "SELECT count(*) AS rows, count(DISTINCT account_id) AS distinct_ids, "
      "count(*) - count(DISTINCT account_id) AS duplicates FROM v_accounts")
    C("uniq_accounts_after", "account_id in accounts_opened_after_snapshot, and overlap with the snapshot",
      lambda: n("accounts", "accounts_after") + "SELECT count(*) AS rows, count(DISTINCT a.account_id) AS distinct_ids, "
      "count(DISTINCT CASE WHEN s.account_id IS NOT NULL THEN a.account_id END) AS also_in_snapshot "
      "FROM v_accounts_after a LEFT JOIN (SELECT DISTINCT account_id FROM v_accounts) s USING (account_id)",
      hint="Accounts in both tables would be counted twice if you UNION them without care.")
    C("uniq_customers", "customer_id in customers",
      lambda: n("customers") + "SELECT count(*) AS rows, count(DISTINCT customer_id) AS distinct_ids FROM v_customers")
    C("uniq_txn", "txn_id in transactions (random subset of files)",
      lambda: n("transactions_sample") + "SELECT count(*) AS rows, count(DISTINCT txn_id) AS distinct_ids, "
      "count(*) - count(DISTINCT txn_id) AS duplicate_rows FROM v_transactions_sample",
      hint="Duplicates may be reversals, re-postings or both legs of a transfer - look at a few before dropping.")
    C("dup_txn_examples", "Example duplicated txn_ids (what differs between the copies?)",
      lambda: n("transactions_sample") + "WITH d AS (SELECT txn_id FROM v_transactions_sample GROUP BY 1 HAVING count(*) > 1 LIMIT 5) "
      "SELECT t.* EXCLUDE (filename) FROM v_transactions_sample t JOIN d USING (txn_id) ORDER BY txn_id LIMIT 20")

    # --------------------------------------------------------- linkage fan-out
    rep.h("2. Customer <-> account linkage: how much does a join multiply rows?")
    C("linkage_roles", "Roles on the linkage table",
      lambda: n("linkage") + "SELECT role, count(*) AS n FROM v_linkage GROUP BY 1 ORDER BY n DESC")
    C("accounts_per_customer", "Accounts per customer record (distribution)",
      lambda: n("linkage") + "SELECT k AS accounts_per_customer, count(*) AS customers FROM "
      "(SELECT customer_id, count(DISTINCT account_id) k FROM v_linkage GROUP BY 1) GROUP BY 1 ORDER BY 1 LIMIT 30")
    C("customers_per_account", "Customer records per account (joint, nominee, guardian)",
      lambda: n("linkage") + "SELECT k AS customers_per_account, count(*) AS accounts FROM "
      "(SELECT account_id, count(DISTINCT customer_id) k FROM v_linkage GROUP BY 1) GROUP BY 1 ORDER BY 1 LIMIT 30",
      hint="If >1, joining account features to customers (or labels to customers) multiplies rows. "
           "Filter role = primary or aggregate first.")
    C("label_join_blowup", "Mule-flag rows before vs after joining to linkage (the classic silent multiplication)",
      lambda: n("mule_flags", "linkage") + "SELECT (SELECT count(*) FROM v_mule_flags) AS flag_rows, "
      "(SELECT count(*) FROM v_mule_flags f JOIN v_linkage l USING (account_id)) AS after_join_all_roles, "
      "(SELECT count(*) FROM v_mule_flags f JOIN v_linkage l USING (account_id) WHERE lower(l.role) LIKE '%primary%') "
      "AS after_join_primary_only")

    # ------------------------------------------------------------- coverage
    rep.h("3. Foreign-key coverage (does every reference resolve?)")
    C("cov_linkage", "linkage -> accounts (snapshot or opened after) and -> customers",
      lambda: n("linkage", "accounts", "accounts_after", "customers") +
      "WITH acc AS (SELECT account_id FROM v_accounts UNION SELECT account_id FROM v_accounts_after) "
      "SELECT count(*) AS linkage_rows, "
      "avg(CASE WHEN account_id IN (SELECT account_id FROM acc) THEN 1 ELSE 0 END) AS share_account_found, "
      "avg(CASE WHEN customer_id IN (SELECT customer_id FROM v_customers) THEN 1 ELSE 0 END) AS share_customer_found "
      "FROM v_linkage")
    for role, label in [("mule_flags", "mule flags"), ("alerts", "alerts"), ("liens", "liens"),
                        ("complaints", "complaints"), ("negative_registry", "negative registry"),
                        ("sessions", "app sessions"), ("bindings", "device bindings"), ("network", "network edges")]:
        C(f"cov_{role}", f"{label}: account_id found in accounts?",
          lambda role=role: n(role, "accounts", "accounts_after") +
          "WITH acc AS (SELECT account_id, 'snapshot' src FROM v_accounts UNION ALL "
          "SELECT account_id, 'after_snapshot' FROM v_accounts_after) "
          f"SELECT count(*) AS rows, count(DISTINCT r.account_id) AS distinct_accounts, "
          "avg(CASE WHEN r.account_id IS NULL THEN 1 ELSE 0 END) AS share_null_account, "
          "avg(CASE WHEN a.src = 'snapshot' THEN 1 ELSE 0 END) AS share_in_snapshot, "
          "avg(CASE WHEN a.src = 'after_snapshot' THEN 1 ELSE 0 END) AS share_opened_after, "
          "avg(CASE WHEN a.src IS NULL AND r.account_id IS NOT NULL THEN 1 ELSE 0 END) AS share_not_found "
          f"FROM v_{role} r LEFT JOIN (SELECT DISTINCT account_id, src FROM acc) a USING (account_id)")
    C("cov_fraud_reported", "Reported fraud txn_ids found in transactions, and what kind of rows they are",
      lambda: n("fraud_reported", "transactions") +
      "SELECT t.dc, t.status_std, t.channel_std, count(*) AS n FROM v_fraud_reported f "
      "LEFT JOIN v_transactions t USING (txn_id) GROUP BY ALL ORDER BY n DESC LIMIT 30",
      hint="Expect debit + SUCCESS. Rows with NULL dc are reported txn_ids not found in the transactions table.")
    C("fraud_reported_dups", "Is a txn_id reported more than once?",
      lambda: n("fraud_reported") + "SELECT count(*) AS rows, count(DISTINCT txn_id) AS distinct_txn FROM v_fraud_reported")
    C("cov_session_txn", "session_txn -> transactions and -> sessions",
      lambda: n("session_txn", "sessions", "transactions") +
      "SELECT count(*) AS rows, "
      "avg(CASE WHEN txn_id IN (SELECT txn_id FROM v_transactions) THEN 1 ELSE 0 END) AS share_txn_found, "
      "avg(CASE WHEN session_id IN (SELECT session_id FROM v_sessions) THEN 1 ELSE 0 END) AS share_session_found, "
      "count(DISTINCT session_id) AS sessions, count(DISTINCT txn_id) AS txns FROM v_session_txn")
    C("txn_per_session", "Transactions per session (a session label = any of its txns)",
      lambda: n("session_txn") + "SELECT k AS txns_per_session, count(*) AS sessions FROM "
      "(SELECT session_id, count(*) k FROM v_session_txn GROUP BY 1) GROUP BY 1 ORDER BY 1 LIMIT 20")

    # ---------------------------------------------------------- cross-bank identity
    rep.h("4. One person, many banks: shared identity hashes")
    for col in ("pan_hash", "aadhaar_hash", "mobile_hash", "address_token"):
        C(f"shared_{col}", f"Customer records sharing the same {col}",
          lambda col=col: n("customers") +
          f"SELECT k AS records_per_value, count(*) AS values_, sum(banks_gt1) AS values_spanning_banks FROM "
          f"(SELECT {col}, count(*) k, (count(DISTINCT bank_id) > 1)::INT banks_gt1 FROM v_customers "
          f"WHERE {col} IS NOT NULL GROUP BY 1) GROUP BY 1 ORDER BY 1 LIMIT 25",
          hint="A long tail (one mobile or address behind many customers) is worth checking against mule flags in stage 3.")
    C("shared_device", "Devices bound to many customers (D3 bindings)",
      lambda: n("bindings") + "SELECT k AS customers_per_device, count(*) AS devices FROM "
      "(SELECT device_id, count(DISTINCT customer_id) k FROM v_bindings GROUP BY 1) GROUP BY 1 ORDER BY 1 LIMIT 25")

    # ---------------------------------------------------------- payees / counterparties
    rep.h("5. Can a payment's counterparty be linked to a payee or an account?")
    C("payee_ref_banks", "payee_ref: unique per bank, or shared across banks?",
      lambda: n("payee_registry") + "SELECT banks AS banks_per_payee_ref, count(*) AS payee_refs FROM "
      "(SELECT payee_ref, count(DISTINCT bank_id) banks FROM v_payee_registry GROUP BY 1) GROUP BY 1 ORDER BY 1",
      hint="If payee_ref spans banks, it is a cross-bank key for the payee side (the exchange's join key).")
    C("payee_identifier_banks", "payee_identifier (UPI ID): seen at how many banks?",
      lambda: n("payee_registry") + "SELECT banks AS banks_per_vpa, count(*) AS vpas FROM "
      "(SELECT payee_identifier, count(DISTINCT bank_id) banks FROM v_payee_registry GROUP BY 1) GROUP BY 1 ORDER BY 1")
    C("payee_types", "Payee types",
      lambda: n("payee_registry") + "SELECT payee_type, count(*) n FROM v_payee_registry GROUP BY 1 ORDER BY n DESC")
    C("network_payee_cov", "network.payee_ref found in payee_registry?",
      lambda: n("network", "payee_registry") + "SELECT count(*) AS edges, "
      "avg(CASE WHEN payee_ref IN (SELECT payee_ref FROM v_payee_registry) THEN 1 ELSE 0 END) AS share_found FROM v_network")
    C("cp_identifier_shape", "What does cp_identifier look like, by channel? (sample)",
      lambda: n("transactions_sample") +
      "SELECT channel_std, cp_type, count(*) AS n, any_value(cp_identifier) AS example, "
      "avg(CASE WHEN cp_identifier LIKE '%@%' THEN 1 ELSE 0 END) AS share_has_at "
      "FROM v_transactions_sample GROUP BY ALL ORDER BY n DESC LIMIT 30")
    C("cp_vs_payee", "UPI cp_identifier values that match a payee_registry UPI ID / payee_ref / negative-registry VPA (sample)",
      lambda: n("transactions_sample", "payee_registry", "negative_registry") +
      "WITH cp AS (SELECT DISTINCT cp_identifier FROM v_transactions_sample "
      "WHERE cp_identifier IS NOT NULL AND channel_std ILIKE '%upi%' LIMIT 200000) "
      "SELECT count(*) AS distinct_cp, "
      "avg(CASE WHEN cp_identifier IN (SELECT payee_identifier FROM v_payee_registry) THEN 1 ELSE 0 END) AS share_eq_payee_identifier, "
      "avg(CASE WHEN cp_identifier IN (SELECT payee_ref FROM v_payee_registry) THEN 1 ELSE 0 END) AS share_eq_payee_ref, "
      "avg(CASE WHEN cp_identifier IN (SELECT vpa FROM v_negative_registry) THEN 1 ELSE 0 END) AS share_eq_negative_vpa "
      "FROM cp",
      hint="cp_identifier is masked. If none match, payee linking must go through D3 network/payee_ref or S5, not the txn row.")
    C("negative_registry_link", "negative_registry: rows with account_id vs VPA, and VPA found in payee_registry",
      lambda: n("negative_registry", "payee_registry") +
      "SELECT source, count(*) AS n, count(account_id) AS with_account, count(vpa) AS with_vpa, "
      "avg(CASE WHEN vpa IN (SELECT payee_identifier FROM v_payee_registry) THEN 1 ELSE 0 END) AS share_vpa_in_payee_registry "
      "FROM v_negative_registry GROUP BY 1 ORDER BY n DESC")

    # ---------------------------------------------------------- S5 joins
    rep.h("6. S5 scam artefacts -> core data")
    C("s5_payments_extract", "payments_extract txn_id and accounts found in D1/D5?",
      lambda: n("s5_payments_extract", "transactions", "accounts", "accounts_after") +
      "WITH acc AS (SELECT account_id FROM v_accounts UNION SELECT account_id FROM v_accounts_after) "
      "SELECT count(*) AS rows, "
      "avg(CASE WHEN txn_id IN (SELECT txn_id FROM v_transactions) THEN 1 ELSE 0 END) AS share_txn_found, "
      "avg(CASE WHEN account_id IN (SELECT account_id FROM acc) THEN 1 ELSE 0 END) AS share_account_found, "
      "avg(CASE WHEN counterparty_account_id IN (SELECT account_id FROM acc) THEN 1 ELSE 0 END) AS share_cp_account_found "
      "FROM v_s5_payments_extract",
      hint="In lite mode D5 holds only 15% of customers, so low shares are expected there; judge this in full mode.")
    C("s5_vpa_directory_cols", "vpa_directory columns (the account <-> UPI ID map?)",
      lambda: n("s5_vpa_directory") + "DESCRIBE SELECT * EXCLUDE (filename) FROM v_s5_vpa_directory")
    if ctx.table("s5_vpa_directory") is not None:
        vcols = [c for c in ctx.columns("s5_vpa_directory") if "vpa" in c.lower()]
        if vcols:
            vc = vcols[0]
            C("s5_vpa_overlap", f"vpa_directory.{vc} in payee_registry.payee_identifier",
              lambda: n("s5_vpa_directory", "payee_registry") +
              f'SELECT count(DISTINCT "{vc}") AS vpas, count(DISTINCT CASE WHEN "{vc}" IN '
              f'(SELECT payee_identifier FROM v_payee_registry) THEN "{vc}" END) AS found_in_payee_registry '
              "FROM v_s5_vpa_directory",
              hint="Overlap here links an account_id to a payee_ref: the account <-> UPI ID map the payee score needs.")

    # ---------------------------------------------------------- evaluation scope
    rep.h("7. Evaluation scope vs what we can see")
    C("scope_mule", "Accounts in the mule-task scope: snapshot vs opened later, and how many have a training flag",
      lambda: n("sub_mule", "accounts", "accounts_after", "mule_flags") +
      "SELECT count(*) AS scope_accounts, "
      "avg(CASE WHEN account_id IN (SELECT account_id FROM v_accounts) THEN 1 ELSE 0 END) AS share_in_snapshot, "
      "avg(CASE WHEN account_id IN (SELECT account_id FROM v_accounts_after) THEN 1 ELSE 0 END) AS share_opened_after, "
      "sum(CASE WHEN account_id IN (SELECT account_id FROM v_mule_flags) THEN 1 ELSE 0 END) AS with_training_flag "
      "FROM v_sub_mule",
      hint="Accounts opened after 2025-09-30 have no history before the evaluation window: they need a separate "
           "cold-start treatment, which is exactly the 'unseen payee' case in the app.")

    rep.save()


if __name__ == "__main__":
    main_guard(main)
