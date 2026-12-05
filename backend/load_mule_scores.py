"""Load the mule model's payee scores into Redis, keyed by PPRT, for /v1/risk/score.

Input is the folder written by ml/train/export_app_scores.py (app_scores.csv.gz + app_meta.json).
Each UPI ID is turned into its PPRT with this server's OPRF key, so Redis holds only tokens,
never a raw UPI ID. Run it with the same OPRF_SECRET_KEY and REDIS_URL as the deployed backend,
otherwise the tokens won't match what the app computes.

    cd backend
    python load_mule_scores.py ../../kaggle_outputs/app_scores            # load
    python load_mule_scores.py ../../kaggle_outputs/app_scores --dry-run  # check only
    python load_mule_scores.py ../../kaggle_outputs/app_scores --env-file path/to/.env

Redis layout (outside the vajra:* prefix, so /v1/demo/reset does not wipe it):
  vajra-model:mule       HASH  first 32 hex chars of the PPRT -> {"s","t","k","r","w"}
  vajra-model:mule:meta  JSON  cut-offs, reason texts, model version, counts
A new load is written to temporary keys and swapped in with RENAME, so lookups never see a
half-loaded table.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

MULE_KEY = "vajra-model:mule"
MULE_META_KEY = "vajra-model:mule:meta"
FIELD_HEX = 32  # 128 bits of the token: collisions are not a concern at this size


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("folder", help="Folder with app_scores.csv.gz and app_meta.json")
    p.add_argument("--dry-run", action="store_true", help="Compute tokens and report, write nothing")
    p.add_argument("--limit", type=int, default=0, help="Only the first N rows (testing)")
    p.add_argument("--env-file", default=None, help="Read OPRF_SECRET_KEY / REDIS_URL from this .env")
    args = p.parse_args()
    for env in ([Path(args.env_file)] if args.env_file else []) + [HERE / ".env", HERE.parent / ".env"]:
        load_dotenv(env, encoding="utf-8-sig")  # utf-8-sig: tolerate a BOM (Windows editors)

    if not os.getenv("OPRF_SECRET_KEY"):
        raise SystemExit("OPRF_SECRET_KEY is not set (backend/.env or the environment).")
    import main as backend  # noqa: E402  (reads OPRF_SECRET_KEY at import)

    scalar = backend._load_oprf_scalar(os.environ["OPRF_SECRET_KEY"])
    folder = Path(args.folder)
    meta = json.loads((folder / "app_meta.json").read_text(encoding="utf-8"))

    t0 = time.time()
    table: dict[str, str] = {}
    with gzip.open(folder / "app_scores.csv.gz", "rt", encoding="utf-8", newline="") as fh:
        for i, row in enumerate(csv.DictReader(fh)):
            if args.limit and i >= args.limit:
                break
            token = backend._derive_oprf_token(row["vpa"], scalar=scalar)
            table[token[:FIELD_HEX]] = json.dumps({
                "s": float(row["score"]), "t": row["tier"], "k": int(row["known_mule"]),
                "r": row["reasons"], "w": row["window"],
            }, separators=(",", ":"))
            if (i + 1) % 10_000 == 0:
                print(f"  {i + 1:,} tokens ({time.time() - t0:.0f}s)", flush=True)
    meta["loaded_rows"] = len(table)
    meta["loaded_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    print(f"{len(table):,} payee tokens in {time.time() - t0:.0f}s")

    if args.dry_run:
        print("dry run: nothing written")
        return

    url = os.getenv("REDIS_URL")
    if not url:
        raise SystemExit("REDIS_URL is not set.")
    import redis

    r = redis.Redis.from_url(url, decode_responses=True, socket_timeout=30)
    tmp_key, tmp_meta = f"{MULE_KEY}:loading", f"{MULE_META_KEY}:loading"
    r.delete(tmp_key, tmp_meta)
    items = list(table.items())
    for start in range(0, len(items), 2_000):
        r.hset(tmp_key, mapping=dict(items[start:start + 2_000]))
    r.set(tmp_meta, json.dumps(meta))
    pipe = r.pipeline(transaction=True)
    pipe.rename(tmp_key, MULE_KEY)
    pipe.rename(tmp_meta, MULE_META_KEY)
    pipe.execute()
    print(f"loaded {r.hlen(MULE_KEY):,} payees into {MULE_KEY}; tiers {meta.get('tiers')}")


if __name__ == "__main__":
    main()
