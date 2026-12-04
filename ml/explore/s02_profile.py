"""Stage 1b - Profile every table: types, missingness, cardinality, ranges, top values.

Large tables are profiled on a random subset of whole files (about --sample-rows rows),
which keeps the run to minutes on Kaggle. Row counts in 01_inventory are always exact.

    python ml/explore/s02_profile.py --mode lite
    python ml/explore/s02_profile.py --mode full --tables "transactions|network"

Answers:
  * null % per column, and whether missingness differs by bank
    ("missing because this bank does not record it" vs "missing for a reason")
  * min / max of dates and amounts (time boundaries, negative or zero amounts)
  * low-cardinality columns with their values (status codes, channels, sources)
"""

from __future__ import annotations

import re

from common import Ctx, Report, base_parser, bank_expr, main_guard, pick_files

TOP_VALUES_MAX_DISTINCT = 40
SKIP_TOP_VALUES = re.compile(r"(text|_id$|^id$|hash|identifier|token|ref$|name|address|url|ip_)", re.I)


def main() -> None:
    p = base_parser(__doc__)
    p.add_argument("--tables", default=None, help="Regex on logical table names to profile")
    args = p.parse_args()
    ctx = Ctx(args)
    rep = Report(ctx, "02_profile", "Stage 1b - Column profiles")
    pattern = re.compile(args.tables) if args.tables else None

    for t in sorted(ctx.all_tables(), key=lambda t: (t.dataset, t.name)):
        if pattern and not pattern.search(t.name):
            continue
        files, sampled = pick_files(t, args.sample_rows)
        scan = t.scan(files)
        label = f"{t.dataset}:{t.name}"
        rep.h(label)
        if sampled:
            rep.p(f"_profiled on {len(files)} of {len(t.files)} files (random whole files)_")
        print(f"  {label}", flush=True)

        # One pass summary: min/max/approx_unique/null% per column.
        rows = rep.check(
            f"{label}:summary", "Summary", f"SUMMARIZE SELECT * EXCLUDE (filename) FROM {scan}",
            max_rows=200,
        )
        if not rows:
            continue
        keep = ("column_name", "column_type", "min", "max", "approx_unique", "null_percentage", "count")
        rep.data["sections"][f"{label}:summary"]["rows"] = [{k: r.get(k) for k in keep} for r in rows]

        # Top values for low-cardinality, non-identifier columns.
        low_card = [r["column_name"] for r in rows
                    if r.get("approx_unique") is not None
                    and int(r["approx_unique"]) <= TOP_VALUES_MAX_DISTINCT
                    and not SKIP_TOP_VALUES.search(r["column_name"])]
        for col in low_card:
            rep.check(
                f"{label}:values:{col}", f"Values of `{col}`",
                f'SELECT "{col}" AS value, count(*) AS n, round(100.0 * count(*) / sum(count(*)) OVER (), 2) AS pct '
                f"FROM {scan} GROUP BY 1 ORDER BY n DESC LIMIT {TOP_VALUES_MAX_DISTINCT}",
            )

        # Missingness by bank, only where it differs (> 5 percentage points between banks).
        cols = [r["column_name"] for r in rows]
        bank = '"bank_id"' if "bank_id" in cols else bank_expr()
        null_exprs = ", ".join(
            f'round(100.0 * (count(*) - count("{c}")) / count(*), 1) AS "{c}"' for c in cols)
        try:
            by_bank = ctx.q(f"SELECT {bank} AS bank, count(*) AS n, {null_exprs} FROM {scan} GROUP BY 1 ORDER BY 1")
        except Exception as exc:  # noqa: BLE001
            by_bank = []
            rep.p(f"_missingness by bank failed: {exc}_")
        if len(by_bank) > 1:
            diffs = []
            for c in cols:
                vals = [b[c] for b in by_bank if b[c] is not None]
                if vals and max(vals) - min(vals) > 5:
                    diffs.append({"column": c, **{str(b["bank"]) or "(none)": b[c] for b in by_bank}})
            rep.h("Null % by bank (columns that differ by more than 5 points)", 3)
            rep.table(diffs)
            rep.data["sections"][f"{label}:null_by_bank"] = diffs

    rep.save()


if __name__ == "__main__":
    main_guard(main)
