"""Shared helpers for the stage 1 data exploration scripts.

These scripts only read the RBIH FIH26 datasets and write small reports. They never
train a model and never copy raw data into the repo.

Table discovery
---------------
Every dataset is a folder of Parquet files (sometimes split per bank, per month or
into many part files) plus a few small CSVs. We turn each file path into a
*logical table name* so that, for example,

    labels_train/mule_flags_BNK_0D317PCJEW.parquet   -> labels_train/mule_flags
    transactions_BNK_1DKTCR5W5B/part-0003.parquet    -> transactions
    network/BNK_39NSYXAQ6V/month=2025-01/x.parquet   -> network
    payees/payee_daily_payers-0007.parquet           -> payees/payee_daily_payers

All files of one logical table are read together with DuckDB (union_by_name, so
banks with extra columns still load) and the source file name is kept in the
`filename` column, so the bank can always be recovered.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import sys
import tempfile
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Optional

import duckdb

# ---------------------------------------------------------------------------
# Dataset discovery
# ---------------------------------------------------------------------------

# key -> substrings that identify the dataset folder (Kaggle slug or folder name)
DATASET_KEYS: dict[str, tuple[str, ...]] = {
    "d1": ("d1-core-banking", "d1_core_banking"),
    "d2a": ("d2a-raw-bank-a",),
    "d2b": ("d2b-raw-bank-b",),
    "d2c": ("d2c-raw-bank-c",),
    "d2d": ("d2d-raw-bank-d",),
    "d2e": ("d2e-raw-bank-e",),
    "d3": ("d3-digital-context", "d3_digital_context"),
    "d4": ("d4-lending-deposits", "d4_lending_deposits"),
    "d5": ("d5-lite-sample", "d5_lite_sample"),
    "s5": ("s5-scam-artefacts", "s5_scam_artefacts"),
}

# Datasets used in each mode. "lite" = D5 (15% customer sample of D1+D3+D4) + S5.
MODE_DATASETS = {
    "lite": ("d5", "s5"),
    "full": ("d1", "d3", "d4", "s5"),
}

DEFAULT_INPUT_ROOTS = ("/kaggle/input",)

DATA_SUFFIXES = (".parquet", ".csv")

_BANK_RE = re.compile(r"_?BNK_[A-Z0-9]+", re.IGNORECASE)
_PARTITION_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=.+$")
_GENERIC_STEM_RE = re.compile(
    r"^(?:part|data|chunk|file|batch|shard)?[-_.]?\d"  # part-0001, 0001, 2024-04, data_0
    r"|^part"  # part-xxxxx
    r"|^(?:data|chunk|file|batch|shard|000)$"  # bare generic names
    r"|^[0-9a-f]{8}-[0-9a-f]{4}-"  # uuid-named files
    r"|^\*?$",
    re.IGNORECASE,
)


def _strip_bank(s: str) -> str:
    return _BANK_RE.sub("", s).strip("_-")


def logical_table_name(rel: Path) -> str:
    """Map a file path (relative to its dataset root) to a logical table name."""
    raw_dirs = list(rel.parts[:-1])
    # A file inside a partition folder (month=...) or a per-bank folder is one piece of the
    # folder's table, whatever the file is called.
    split_folder = any(_PARTITION_RE.match(p) or _BANK_RE.search(p) for p in raw_dirs)
    dirs = [p for p in raw_dirs if not _PARTITION_RE.match(p)]
    dirs = [d for d in (_strip_bank(d) for d in dirs) if d]
    if split_folder and dirs:
        return "/".join(dirs)
    stem = rel.name
    for suf in (".parquet", ".csv", ".zst", ".gz"):
        if stem.lower().endswith(suf):
            stem = stem[: -len(suf)]
    stem_norm = _strip_bank(stem)
    stem_norm = re.sub(r"[-_]\d+$", "", stem_norm)  # payee_daily_payers-0007
    if not stem_norm or _GENERIC_STEM_RE.match(stem_norm) or (dirs and stem_norm == dirs[-1]):
        parts = dirs
    else:
        parts = dirs + [stem_norm]
    return "/".join(parts) if parts else stem_norm or stem


@dataclass
class Table:
    dataset: str
    name: str
    files: list[Path] = field(default_factory=list)

    @property
    def fmt(self) -> str:
        exts = {f.suffix.lower() for f in self.files}
        return "csv" if exts == {".csv"} else "parquet"

    @property
    def size_bytes(self) -> int:
        return sum(f.stat().st_size for f in self.files)

    @property
    def is_partitioned(self) -> bool:
        return any("=" in p for f in self.files for p in f.parts)

    def file_list_sql(self, files: Optional[list[Path]] = None) -> str:
        fl = files if files is not None else self.files
        return "[" + ", ".join(sql_str(f.as_posix()) for f in fl) + "]"

    def scan(self, files: Optional[list[Path]] = None) -> str:
        """DuckDB table expression that reads this logical table."""
        fl = self.file_list_sql(files)
        if self.fmt == "csv":
            return f"read_csv({fl}, union_by_name=true, filename=true, sample_size=-1)"
        hive = "true" if self.is_partitioned else "false"
        return f"read_parquet({fl}, union_by_name=true, filename=true, hive_partitioning={hive})"


def sql_str(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def find_dataset_roots(input_roots: Iterable[str], overrides: dict[str, str]) -> dict[str, Path]:
    roots: dict[str, Path] = {k: Path(v) for k, v in overrides.items()}
    for base in input_roots:
        base_p = Path(base)
        if not base_p.exists():
            continue
        # Kaggle mounts datasets at depth 1-3 depending on the notebook version.
        for dirpath, dirnames, _ in os.walk(base_p):
            depth = len(Path(dirpath).relative_to(base_p).parts)
            name = Path(dirpath).name.lower()
            for key, needles in DATASET_KEYS.items():
                if key not in roots and any(n in name for n in needles):
                    roots[key] = Path(dirpath)
            if depth >= 3:
                dirnames[:] = []
    return roots


def discover_tables(dataset: str, root: Path) -> dict[str, Table]:
    tables: dict[str, Table] = {}
    for f in sorted(root.rglob("*")):
        if not f.is_file() or f.suffix.lower() not in DATA_SUFFIXES:
            continue
        if f.name.startswith("sample_submission"):
            name = f.stem
        else:
            name = logical_table_name(f.relative_to(root))
        tables.setdefault(name, Table(dataset, name)).files.append(f)
    return tables


# ---------------------------------------------------------------------------
# Context: datasets + tables + DuckDB connection + report output
# ---------------------------------------------------------------------------

# Logical names we look up by role, in preference order (full datasets first, then D5).
ALIASES: dict[str, tuple[str, ...]] = {
    "transactions": ("transactions", "transactions/harmonised"),
    "accounts": ("customers/accounts_snapshot",),
    "accounts_after": ("customers/accounts_opened_after_snapshot",),
    "linkage": ("customers/customer_account_linkage",),
    # customers/customers.parquet collapses to "customers" (file named like its folder)
    "customers": ("customers/customers", "customers"),
    "mule_flags": ("labels_train/mule_flags",),
    "alerts": ("labels_train/alerts",),
    "complaints": ("labels_train/complaints",),
    "fraud_reported": ("labels_train/fraud_transactions_reported",),
    "liens": ("labels_train/liens",),
    "banks": ("reference/banks",),
    "sessions": ("devices/sessions",),
    "session_txn": ("devices/session_txn",),
    "bindings": ("devices/bindings",),
    "mobile_changes": ("devices/mobile_number_changes",),
    "network": ("network",),
    "payee_registry": ("payees/payee_registry",),
    "negative_registry": ("payees/negative_registry",),
    "payee_daily_payers": ("payees/payee_daily_payers",),
    "sub_mule": ("sample_submission_mule_accounts",),
    "sub_fraud": ("sample_submission_fraud_transactions",),
    "sub_sessions": ("sample_submission_payment_sessions",),
    # S5
    "s5_payments_extract": ("payments_extract",),
    "s5_vpa_directory": ("vpa_directory",),
    "s5_scam_reports": ("scam_reports",),
    "s5_suspect_registry": ("suspect_registry",),
    "s5_account_profile": ("account_profile",),
    "s5_train_labels_reports": ("train_labels_reports",),
}


class Ctx:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.mode: str = args.mode
        self.out_dir = Path(args.out).resolve()
        self.out_dir.mkdir(parents=True, exist_ok=True)
        overrides = dict(kv.split("=", 1) for kv in (args.root or []))
        all_roots = find_dataset_roots(args.input_root or DEFAULT_INPUT_ROOTS, overrides)
        wanted = MODE_DATASETS[self.mode]
        self.roots = {k: v for k, v in all_roots.items() if k in wanted}
        self.missing = [k for k in wanted if k not in self.roots]
        self.tables: dict[str, dict[str, Table]] = {
            k: discover_tables(k, v) for k, v in self.roots.items()
        }
        self.con = duckdb.connect()
        tmp = Path(args.tmp or tempfile.gettempdir()) / "vajra_duckdb_tmp"
        tmp.mkdir(parents=True, exist_ok=True)
        self.con.execute(f"SET temp_directory={sql_str(tmp.as_posix())}")
        self.con.execute(f"SET memory_limit={sql_str(args.memory)}")
        if args.threads:
            self.con.execute(f"SET threads={int(args.threads)}")
        self.con.execute("SET preserve_insertion_order=false")

    # -- lookups -----------------------------------------------------------
    def all_tables(self) -> list[Table]:
        return [t for ds in self.tables.values() for t in ds.values()]

    def table(self, role: str) -> Optional[Table]:
        names = ALIASES.get(role, (role,))
        order = [d for d in MODE_DATASETS[self.mode] if d in self.tables]
        for name in names:
            for ds in order:
                t = self.tables[ds].get(name)
                if t is not None:
                    return t
        return None

    def scan(self, role: str) -> str:
        t = self.table(role)
        if t is None:
            raise MissingTable(role)
        return t.scan()

    def need(self, *roles: str) -> str:
        """Create DuckDB views v_<role> for the given roles (raises MissingTable). Returns ''.

        Role "<x>_sample" gives a view over a random file subset of <x> (see --sample-rows).
        Use inside a check lambda:  lambda: ctx.need("accounts") + "SELECT ... FROM v_accounts"
        """
        if not hasattr(self, "_views"):
            self._views: set[str] = set()
        for role in roles:
            if role in self._views:
                continue
            if role.endswith("_sample"):
                expr = self.scan_sampled(role[: -len("_sample")])
            else:
                expr = self.scan(role)
            self.con.execute(f"CREATE OR REPLACE VIEW v_{role} AS SELECT * FROM {expr}")
            self._views.add(role)
        return ""

    def scan_sampled(self, role: str) -> str:
        """Like scan(), but on a random subset of whole files (about --sample-rows rows)."""
        t = self.table(role)
        if t is None:
            raise MissingTable(role)
        files, _ = pick_files(t, self.args.sample_rows)
        return t.scan(files)

    def columns(self, role: str) -> list[str]:
        t = self.table(role)
        if t is None:
            return []
        return [r[0] for r in self.con.execute(f"DESCRIBE SELECT * FROM {t.scan()}").fetchall()]

    def has_cols(self, role: str, *cols: str) -> bool:
        have = set(self.columns(role))
        return all(c in have for c in cols)

    # -- query helpers -----------------------------------------------------
    def q(self, sql: str) -> list[dict[str, Any]]:
        cur = self.con.execute(sql)
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    def q1(self, sql: str) -> Any:
        row = self.con.execute(sql).fetchone()
        return row[0] if row else None


class MissingTable(Exception):
    pass


def pick_files(t: Table, sample_rows: int, seed: int = 7) -> tuple[list[Path], bool]:
    """Random whole files of a table adding up to about sample_rows rows. Returns (files, sampled?)."""
    if t.fmt != "parquet":
        return t.files, False
    import pyarrow.parquet as pq

    counts = [(f, pq.read_metadata(f).num_rows) for f in t.files]
    if sum(c for _, c in counts) <= sample_rows:
        return t.files, False
    rng = random.Random(seed)
    rng.shuffle(counts)
    chosen, acc = [], 0
    for f, c in counts:
        chosen.append(f)
        acc += c
        if acc >= sample_rows:
            break
    return chosen, True


def base_parser(description: str) -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=description)
    p.add_argument("--mode", choices=sorted(MODE_DATASETS), default="lite",
                   help="lite = D5 + S5 (fast); full = D1 + D3 + D4 + S5")
    p.add_argument("--input-root", action="append",
                   help="Folder that contains the mounted datasets (default /kaggle/input). Repeatable.")
    p.add_argument("--root", action="append", metavar="KEY=PATH",
                   help="Explicit dataset folder, e.g. d1=/kaggle/input/fih26-d1-core-banking. Repeatable.")
    p.add_argument("--out", default=os.environ.get("VAJRA_OUT", "/kaggle/working/explore_reports"),
                   help="Where reports are written")
    p.add_argument("--memory", default="20GB", help="DuckDB memory limit (Kaggle CPU has ~30GB)")
    p.add_argument("--threads", type=int, default=0)
    p.add_argument("--tmp", default=None, help="Spill folder for DuckDB (default: system temp)")
    p.add_argument("--sample-rows", type=int, default=20_000_000,
                   help="Profile at most about this many rows per table (whole files are sampled)")
    return p


# ---------------------------------------------------------------------------
# Report writing
# ---------------------------------------------------------------------------


class Report:
    """Collects sections and writes <name>.md (for people) and <name>.json (for code)."""

    def __init__(self, ctx: Ctx, name: str, title: str):
        self.ctx = ctx
        self.name = name
        self.title = title
        self.lines: list[str] = [f"# {title}", "", f"_mode: {ctx.mode} | datasets: "
                                 + ", ".join(f"{k}={v}" for k, v in ctx.roots.items()) + "_", ""]
        if ctx.missing:
            self.lines += [f"**Missing datasets for this mode:** {', '.join(ctx.missing)} "
                           "(add them as notebook inputs or pass --root KEY=PATH)", ""]
        self.data: dict[str, Any] = {"mode": ctx.mode, "roots": {k: str(v) for k, v in ctx.roots.items()},
                                     "sections": {}}
        self.t0 = time.time()

    def h(self, text: str, level: int = 2) -> None:
        self.lines += ["#" * level + " " + text, ""]

    def p(self, text: str) -> None:
        self.lines += [text, ""]

    def table(self, rows: list[dict[str, Any]], max_rows: int = 60) -> None:
        if not rows:
            self.lines += ["_(no rows)_", ""]
            return
        cols = list(rows[0].keys())
        self.lines.append("| " + " | ".join(cols) + " |")
        self.lines.append("|" + "---|" * len(cols))
        for r in rows[:max_rows]:
            self.lines.append("| " + " | ".join(_fmt(r.get(c)) for c in cols) + " |")
        if len(rows) > max_rows:
            self.lines.append(f"| … {len(rows) - max_rows} more rows in the JSON report |" + " |" * (len(cols) - 1))
        self.lines.append("")

    def check(self, key: str, question: str, sql: Any, hint: str = "", max_rows: int = 60) -> list[dict[str, Any]]:
        """Run one check; never let a failure stop the report.

        `sql` may be a string or a zero-argument callable returning one, so that a missing
        table (ctx.scan raises MissingTable) is reported as skipped instead of crashing.
        """
        self.h(question, 3)
        t = time.time()
        try:
            if callable(sql):
                sql = sql()
            rows = self.ctx.q(sql)
            self.table(rows, max_rows=max_rows)
            if hint:
                self.p(f"> {hint}")
            self.data["sections"][key] = {"question": question, "rows": _jsonable(rows), "sql": sql,
                                          "seconds": round(time.time() - t, 1)}
            print(f"  ok   {key} ({time.time() - t:.1f}s)", flush=True)
            return rows
        except MissingTable as exc:
            self.p(f"_skipped: table `{exc}` not found in this mode_")
            self.data["sections"][key] = {"question": question, "skipped": f"missing table {exc}"}
            print(f"  skip {key} (missing {exc})", flush=True)
        except Exception as exc:  # noqa: BLE001 - report and continue
            msg = f"{type(exc).__name__}: {exc}".splitlines()[0][:400]
            self.p(f"_error: {msg}_")
            self.data["sections"][key] = {"question": question, "error": msg, "sql": sql}
            print(f"  FAIL {key}: {msg}", flush=True)
            if os.environ.get("VAJRA_DEBUG"):
                traceback.print_exc()
        return []

    def save(self) -> Path:
        self.lines += [f"_finished in {time.time() - self.t0:.0f}s_", ""]
        md = self.ctx.out_dir / f"{self.name}.md"
        md.write_text("\n".join(self.lines), encoding="utf-8")
        (self.ctx.out_dir / f"{self.name}.json").write_text(
            json.dumps(_jsonable(self.data), indent=2, default=str), encoding="utf-8")
        print(f"wrote {md}", flush=True)
        return md


def _fmt(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        if v != v:  # NaN
            return "NaN"
        return f"{v:,.4g}" if abs(v) < 1e6 else f"{v:,.0f}"
    if isinstance(v, int) and not isinstance(v, bool):
        return f"{v:,}"
    s = str(v).replace("|", "\\|").replace("\n", " ")
    return s if len(s) <= 80 else s[:77] + "…"


def _jsonable(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, (str, int, float, bool)) or obj is None:
        return obj
    return str(obj)


def human_bytes(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024:
            return f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} PB"


def bank_expr(col: str = "filename") -> str:
    """Bank id recovered from the file path (works even when a table has no bank_id column)."""
    return f"regexp_extract({col}, 'BNK_[A-Z0-9]+', 0)"


def main_guard(fn) -> None:
    try:
        fn()
    except KeyboardInterrupt:
        sys.exit(130)
