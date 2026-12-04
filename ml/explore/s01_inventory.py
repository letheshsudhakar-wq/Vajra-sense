"""Stage 1a - Inventory: what files and tables exist, how big they are, and their schemas.

Reads only Parquet footers (metadata), so it is fast even on the 11.8 GB D1.

    python ml/explore/s01_inventory.py --mode lite
    python ml/explore/s01_inventory.py --mode full

Answers:
  * which logical tables each dataset has, with file count, size and exact row count
  * column names and types of every table
  * whether files of the same table disagree on schema (bank-specific columns, type drift)
  * where README.md / TASKS.md / MANIFEST.json live, so you read them first
"""

from __future__ import annotations

from collections import Counter

import pyarrow.parquet as pq

from common import Ctx, Report, base_parser, human_bytes, main_guard


def parquet_rows_and_schemas(files):
    rows = 0
    schemas: Counter = Counter()
    per_file_cols: list[set[str]] = []
    for f in files:
        md = pq.read_metadata(f)
        rows += md.num_rows
        sch = md.schema.to_arrow_schema()
        sig = tuple((n, str(sch.field(n).type)) for n in sch.names)
        schemas[sig] += 1
        per_file_cols.append(set(sch.names))
    return rows, schemas, per_file_cols


def main() -> None:
    args = base_parser(__doc__).parse_args()
    ctx = Ctx(args)
    rep = Report(ctx, "01_inventory", "Stage 1a - Inventory of tables, sizes and schemas")

    rep.h("Documentation files (read these before anything else)")
    docs = []
    for ds, root in ctx.roots.items():
        for name in ("README.md", "TASKS.md", "MANIFEST.json", "SCHEMA.json"):
            for f in root.rglob(name):
                docs.append({"dataset": ds, "file": str(f)})
        for f in root.rglob("docs/*"):
            docs.append({"dataset": ds, "file": str(f)})
    rep.table(docs)

    summary = []
    schema_notes = []
    for t in sorted(ctx.all_tables(), key=lambda t: (t.dataset, t.name)):
        print(f"  {t.dataset}:{t.name} ({len(t.files)} files)", flush=True)
        if t.fmt == "parquet":
            try:
                rows, schemas, per_file_cols = parquet_rows_and_schemas(t.files)
            except Exception as exc:  # noqa: BLE001
                summary.append({"dataset": t.dataset, "table": t.name, "files": len(t.files),
                                "size": human_bytes(t.size_bytes), "rows": None,
                                "columns": f"error: {exc}"})
                continue
            main_sig = schemas.most_common(1)[0][0]
            cols = ", ".join(f"{n}:{ty}" for n, ty in main_sig)
            all_cols = set().union(*per_file_cols)
            partial = sorted(c for c in all_cols if sum(c in s for s in per_file_cols) < len(per_file_cols))
            if len(schemas) > 1:
                schema_notes.append({
                    "dataset": t.dataset, "table": t.name, "distinct_schemas": len(schemas),
                    "columns_missing_in_some_files": ", ".join(partial) or "(same names, types differ)",
                })
        else:
            rows = ctx.q1(f"SELECT count(*) FROM {t.scan()}")
            cols = ", ".join(f"{r['column_name']}:{r['column_type']}" for r in
                             ctx.q(f"DESCRIBE SELECT * EXCLUDE (filename) FROM {t.scan()}"))
        summary.append({
            "dataset": t.dataset, "table": t.name, "format": t.fmt, "files": len(t.files),
            "partitioned": t.is_partitioned, "size": human_bytes(t.size_bytes), "rows": rows,
            "columns": cols,
        })

    rep.h("Tables")
    rep.p("Row counts are exact (from file metadata). Compare them with the README tables: "
          "a mismatch means the discovery grouped files wrongly or a download is incomplete.")
    rep.table([{k: v for k, v in r.items() if k != "columns"} for r in summary], max_rows=500)

    rep.h("Columns per table")
    for r in summary:
        rep.p(f"**{r['dataset']}:{r['table']}** - {r['columns']}")

    rep.h("Schema differences between files of the same table")
    rep.p("Different banks record differently. Columns that exist only in some files will be NULL for "
          "the others after union - do not read those NULLs as 'missing for a reason'.")
    rep.table(schema_notes)

    rep.data["sections"]["tables"] = summary
    rep.data["sections"]["schema_differences"] = schema_notes
    rep.data["sections"]["docs"] = docs
    rep.save()


if __name__ == "__main__":
    main_guard(main)
