"""Build a tiny synthetic stand-in for the D5 + S5 folder layout, to smoke-test the scripts.

It only mimics file layout and column names from the dataset cards. The values are random
and carry no meaning - never use it to judge features or models.

    python ml/explore/tests/make_fixture.py OUT_DIR
    python ml/explore/run_all.py --mode lite --input-root OUT_DIR --out OUT_DIR/reports
"""

from __future__ import annotations

import random
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

BANKS = ["BNK_AAA1111111", "BNK_BBB2222222"]
N_ACCOUNTS = 2000
N_TXNS = 40000
N_MULES = 150
R = random.Random(1)


def w(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.suffix == ".csv":
        import csv

        with path.open("w", newline="", encoding="utf-8") as fh:
            wr = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
            wr.writeheader()
            wr.writerows(rows)
    else:
        pq.write_table(pa.Table.from_pylist(rows), path)


def ts(d0: date, days: int) -> datetime:
    return datetime(d0.year, d0.month, d0.day) + timedelta(days=R.randint(0, days), seconds=R.randint(0, 86399))


def main(out: Path) -> None:
    d5 = out / "fih26-d5-lite-sample"
    s5 = out / "fih26-s5-scam-artefacts"
    (d5).mkdir(parents=True, exist_ok=True)
    (d5 / "README.md").write_text("fixture", encoding="utf-8")
    (d5 / "TASKS.md").write_text("fixture", encoding="utf-8")

    accounts, customers, linkage = [], [], []
    for i in range(N_ACCOUNTS):
        bank = BANKS[i % 2]
        cid, aid = f"C{i:05d}", f"A{i:05d}"
        customers.append({"customer_id": cid, "bank_id": bank, "pan_hash": f"P{i % 350}",
                          "aadhaar_hash": f"U{i % 380}", "mobile_hash": f"M{i % 300}", "address_token": f"T{i % 200}"})
        accounts.append({"account_id": aid, "customer_id": cid, "bank_id": bank, "product_family": R.choice(["SA", "CA"]),
                         "scheme_type": R.choice(["regular", "pmjdy"]), "open_date": date(2023, 1, 1) + timedelta(days=R.randint(0, 900)),
                         "status": R.choice(["active", "active", "frozen"]), "status_code_raw": "X",
                         "close_date": None, "lien_amount": R.choice([0.0, 0.0, 500.0]), "sourced_by": f"AG{i % 9}",
                         "open_channel": "branch"})
        linkage.append({"customer_id": cid, "account_id": aid, "role": "primary"})
        if i % 25 == 0:
            linkage.append({"customer_id": f"C{(i + 1):05d}", "account_id": aid, "role": "joint"})
    after = [{**a, "account_id": "N" + a["account_id"][1:]} for a in accounts[:20]]
    w(d5 / "customers/accounts_snapshot.parquet", accounts)
    w(d5 / "customers/accounts_opened_after_snapshot.parquet", after)
    w(d5 / "customers/customers.parquet", customers)
    w(d5 / "customers/customer_account_linkage.parquet", linkage)

    flagged = [a["account_id"] for a in accounts[:N_MULES]]
    for b in BANKS:
        w(d5 / f"labels_train/mule_flags_{b}.parquet",
          [{"account_id": a, "flag_date": date(2024, 11, 1) + timedelta(days=R.randint(0, 325)), "source": "investigation"}
           for a in flagged if accounts[int(a[1:])]["bank_id"] == b])
        w(d5 / f"labels_train/alerts_{b}.parquet",
          [{"alert_id": f"AL{b[-3:]}{k}", "account_id": R.choice(accounts)["account_id"], "alert_date": date(2025, 3, 1),
            "source": "tm", "reason": R.choice(["velocity", "structuring"]), "investigated": True,
            "status": R.choice(["closed_fp", "escalated"]), "analyst_id": "AN1", "disposition_date": date(2025, 3, 9)}
           for k in range(40)])
    w(d5 / "labels_train/liens.parquet",
      [{"lien_id": f"L{k}", "bank_id": BANKS[0], "account_id": R.choice(flagged + [accounts[50]["account_id"]]),
        "request_ref": "R", "authority": "police", "lien_type": "debit_freeze", "lien_amount": 1000.0,
        "marked_ts": ts(date(2025, 1, 1), 250), "release_date": None, "release_reason": None} for k in range(25)])
    w(d5 / "labels_train/complaints.parquet",
      [{"complaint_id": f"CP{k}", "bank_id": BANKS[1], "account_id": R.choice(accounts)["account_id"],
        "complaint_ts": ts(date(2025, 1, 1), 250), "channel": "1930", "category": "upi_fraud", "stated_rrn": "x",
        "stated_amount": 5000.0, "stated_txn_date": date(2025, 2, 1)} for k in range(15)])

    txns = {b: [] for b in BANKS}
    for k in range(N_TXNS):
        a = R.choice(accounts)
        b = a["bank_id"]
        row = {"txn_id": f"T{k:06d}", "bank_id": b, "account_id": a["account_id"],
               "txn_ts": ts(date(2024, 4, 1), 720), "ts_precision": "second" if b == BANKS[0] else "minute",
               "amount": round(R.uniform(10, 20000), 2), "dc": R.choice("CD"),
               "channel_std": R.choice(["UPI", "IMPS", "ATM", "POS"]), "status_std": R.choice(["SUCCESS"] * 9 + ["FAILED"]),
               "cp_identifier": f"user{R.randint(0, 300)}@ok", "cp_type": "individual", "mcc": None,
               "is_system_entry": False}
        if b == BANKS[0]:
            row["balance_after"] = round(R.uniform(0, 50000), 2)  # only one bank provides it
        txns[b].append(row)
    # Mules: bursts of many small credits from different payers, forwarded out the same day.
    k = N_TXNS
    for aid in flagged:
        a = accounts[int(aid[1:])]
        for _ in range(R.randint(5, 25)):
            t0 = ts(date(2024, 10, 1), 540)
            amt = round(R.uniform(2000, 15000), 2)
            for dc, dt, cp in (("C", 0, f"payer{R.randint(0, 9999)}@ok"), ("D", R.randint(60, 7200), f"cashout{R.randint(0, 20)}@ok")):
                txns[a["bank_id"]].append({
                    "txn_id": f"T{k:06d}", "bank_id": a["bank_id"], "account_id": aid,
                    "txn_ts": t0 + timedelta(seconds=dt), "ts_precision": "second" if a["bank_id"] == BANKS[0] else "minute",
                    "amount": amt if dc == "C" else round(amt * 0.98, 2), "dc": dc, "channel_std": "UPI",
                    "status_std": "SUCCESS", "cp_identifier": cp, "cp_type": "individual", "mcc": None,
                    "is_system_entry": False, **({"balance_after": 50.0} if a["bank_id"] == BANKS[0] else {})})
                k += 1
    txns[BANKS[1]].append(dict(txns[BANKS[1]][0]))  # one duplicated txn_id
    for b, rows in txns.items():
        w(d5 / f"transactions/harmonised/{b}/part-0000.parquet", rows)
    debits = [t for rows in txns.values() for t in rows if t["dc"] == "D"]
    w(d5 / "labels_train/fraud_transactions_reported.parquet",
      [{"txn_id": t["txn_id"], "report_date": (t["txn_ts"] + timedelta(days=R.randint(0, 40))).date()}
       for t in R.sample(debits, 60)])

    sessions = [{"session_id": f"S{k}", "bank_id": BANKS[0], "customer_id": "C00000", "account_id": R.choice(accounts)["account_id"],
                 "device_id": f"D{k % 50}", "start_ts": ts(date(2025, 1, 1), 400), "active_call_flag": R.random() < .1,
                 "screen_share_flag": False, "new_payee_added": R.random() < .2} for k in range(300)]
    w(d5 / "devices/sessions/part-0.parquet", sessions)
    w(d5 / "devices/session_txn/part-0.parquet",
      [{"session_id": s["session_id"], "txn_id": f"T{R.randint(0, N_TXNS - 1):06d}"} for s in sessions])
    w(d5 / "devices/bindings/part-0.parquet",
      [{"customer_id": c["customer_id"], "account_id": f"A{int(c['customer_id'][1:]):05d}", "device_id": f"D{k % 120}",
        "bind_ts": ts(date(2024, 4, 1), 500), "bind_reason": "new"} for k, c in enumerate(customers)])
    # Like the real file: one hive partition per bank, month = months since 2024-04 (0..23).
    for b in BANKS:
        w(d5 / f"network/bank_id={b}/part-0.parquet",
          [{"account_id": R.choice(accounts)["account_id"], "payee_ref": f"PR{R.randint(0, 299)}",
            "month": R.randint(0, 23), "n_txn": 2, "amount": 900.0} for _ in range(3000)])
    w(d5 / "payees/payee_registry.parquet",
      [{"payee_ref": f"PR{k}", "bank_id": BANKS[k % 2], "payee_identifier": f"user{k}@ok", "payee_type": "person",
        "vpa_created_date": date(2024, 6, 1), "first_seen_ts": ts(date(2024, 6, 1), 300)} for k in range(300)])
    w(d5 / "payees/negative_registry.parquet",
      [{"account_id": flagged[k], "vpa": f"user{k}@ok", "listed_ts": ts(date(2025, 6, 1), 250), "source": "portal"}
       for k in range(12)])
    for part in (1, 2):
        w(d5 / f"payees/payee_daily_payers-{part:04d}.parquet",
          [{"payee_ref": f"PR{k}", "date": date(2025, part, 1), "distinct_payers": R.randint(1, 9)} for k in range(100)])
    w(d5 / "reference/banks.csv", [{"bank_id": b, "bank_name": f"Bank {i}"} for i, b in enumerate(BANKS)])
    w(d5 / "sample_submission_mule_accounts.csv", [{"account_id": a["account_id"], "score": 0.0} for a in accounts[:300]])

    (s5).mkdir(parents=True, exist_ok=True)
    (s5 / "README.md").write_text("fixture", encoding="utf-8")
    w(s5 / "payments_extract/month=2025-02/part-0.parquet",
      [{"txn_id": t["txn_id"], "ts": ts(date(2024, 10, 1), 360), "account_id": t["account_id"],
        "direction": R.choice(["DEBIT", "CREDIT"]), "amount": 1500.0,
        "counterparty_account_id": R.choice(accounts)["account_id"]} for t in R.sample(debits, 50)])
    w(s5 / "vpa_directory/vpa_directory.csv",
      [{"account_id": accounts[k]["account_id"], "vpa": f"user{k}@ok", "bank_id": accounts[k]["bank_id"],
        "created_date": date(2024, 1, 1), "status": "active"} for k in range(80)])
    w(s5 / "scam_reports/scam_reports.csv",
      [{"report_id": f"R{k}", "reporter_customer_id": "C00001", "report_ts": ts(date(2024, 10, 1), 300),
        "suspect_vpa": f"user{k}@ok"} for k in range(5)])
    print(f"fixture written to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "fixture"))
