"""Run every stage 1 exploration script in order with the same arguments.

    python ml/explore/run_all.py --mode lite           # D5 + S5, minutes
    python ml/explore/run_all.py --mode full           # D1 + D3 + D4 + S5, longer
    python ml/explore/run_all.py --mode lite --only s03 s04

Reports land in --out (default /kaggle/working/explore_reports): one .md and one .json per script.
"""

from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPTS = ["s01_inventory.py", "s02_profile.py", "s03_keys_joins.py", "s04_labels_time.py"]


def main() -> None:
    argv = sys.argv[1:]
    only: list[str] = []
    if "--only" in argv:
        i = argv.index("--only")
        j = i + 1
        while j < len(argv) and not argv[j].startswith("--"):
            only.append(argv[j])
            j += 1
        argv = argv[:i] + argv[j:]
    failed = []
    for script in SCRIPTS:
        if only and not any(script.startswith(o) for o in only):
            continue
        print(f"\n=== {script} ===", flush=True)
        t = time.time()
        rc = subprocess.call([sys.executable, str(HERE / script), *argv], cwd=str(HERE))
        print(f"=== {script} finished rc={rc} in {time.time() - t:.0f}s ===", flush=True)
        if rc != 0:
            failed.append(script)
    if failed:
        print("FAILED: " + ", ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
