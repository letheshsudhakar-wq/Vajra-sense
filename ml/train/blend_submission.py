"""Re-blend a mule submission from scores_eval.parquet without retraining.

The leaderboard scores ONE file on two quarters: public (Oct-Dec 2025) and final/private
(Jan-Mar 2026). train_mule.py writes max(score in Oct-Dec, score in Jan-Mar) per account. But an
account is flagged only once, so a mule caught in Oct-Dec is a negative in Jan-Mar: ranking it by its
Oct-Dec score fills the private top with accounts that are already done. These variants lean on the
Jan-Mar features instead, by different amounts:

  union      - P(flagged in Oct-Dec or Jan-Mar) = 1 - (1-p1)(1-p2): best single ranking for both
  max        - current behaviour (max over the two quarters)
  w05        - Jan-Mar score + 0.5 x Oct-Dec score
  w03        - Jan-Mar score + 0.3 x Oct-Dec score
  private    - Jan-Mar score only (Oct-Dec only for accounts missing in Jan-Mar)

Known mules (flagged before their quarter) always go last (prior_bottom).

    python blend_submission.py --scores mule_model/scores_eval.parquet \
        --scope mule_model/submission_mule_accounts_prior_bottom.csv --out mule_model/blends
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scores", required=True, help="scores_eval.parquet from train_mule.py")
    ap.add_argument("--scope", required=True, help="any earlier submission CSV: its account_id list is the scope")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    s = pd.read_parquet(args.scores, columns=["account_id", "window_key", "raw_score", "prior_flagged"])
    keys = sorted(s.window_key.unique())
    if len(keys) != 2:
        raise SystemExit(f"expected 2 evaluation windows, found {keys}")
    pub, priv = keys  # chronological: Oct-Dec 2025, Jan-Mar 2026
    # Known mules last: same shift train_mule.py uses for prior_bottom.
    s["r"] = s.raw_score - np.where(s.prior_flagged == 1, 1.0, 0.0)
    wide = s.pivot_table(index="account_id", columns="window_key", values="r", aggfunc="max")
    a, b = wide.get(pub), wide.get(priv)

    # P(flagged in Oct-Dec OR Jan-Mar): one ranking that serves both quarters' labels.
    p = s.assign(p=s.raw_score.clip(0, 1)).pivot_table(index="account_id", columns="window_key", values="p", aggfunc="max")
    known = s.groupby("account_id").prior_flagged.max().reindex(p.index).fillna(0)
    union = 1 - (1 - p.get(pub).fillna(0)) * (1 - p.get(priv).fillna(0)) - known

    variants = {
        "union": union,
        "max": wide.max(axis=1),
        "w05": b.fillna(a) + 0.5 * a.fillna(b),
        "w03": b.fillna(a) + 0.3 * a.fillna(b),
        "private": b.fillna(a),
    }
    scope = pd.read_csv(args.scope, usecols=["account_id"])
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for name, v in variants.items():
        sub = scope.merge(v.rename("score").reset_index(), on="account_id", how="left")
        lo = sub.score.min()
        sub["score"] = sub.score.fillna(lo - 1.0)  # no features: last
        sub["score"] = ((sub.score - sub.score.min()) / (sub.score.max() - sub.score.min())).round(8)
        path = out / f"submission_mule_{name}.csv"
        sub.to_csv(path, index=False)
        print(f"{path}  rows {len(sub):,}")


if __name__ == "__main__":
    main()
