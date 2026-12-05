"""Turn the mule model's account scores into payee scores the app can look up by UPI ID.

The app checks a payee by UPI ID (VPA). The model scores accounts. S5 `vpa_directory` maps
VPAs to accounts, and the negative registry adds the VPAs of listed accounts. This script joins
them and writes one row per VPA with the account's most recent score.

    python export_app_scores.py \\
        --scores /kaggle/working/mule_model/scores_eval.parquet \\
        --model  /kaggle/working/mule_model/model_mule.joblib \\
        --vpa    /kaggle/input/.../vpa_directory.parquet \\
        --negative /kaggle/input/.../negative_registry.parquet   # optional
        --out    /kaggle/working/app_scores

Outputs (in --out):
  app_scores.csv.gz   vpa, bank_id, score, tier, known_mule, reasons, window
  app_meta.json       cut-offs, reason texts, model version: loaded with the scores
  demo_payees.csv     a few HIGH / MEDIUM / LOW UPI IDs to try in the app

The VPAs here are plain text. backend/load_mule_scores.py turns each one into its PPRT with the
server's OPRF key before anything reaches Redis, so the server never stores a raw UPI ID.
Don't commit these files: they are derived from the RBIH data.

Only behavioural reasons are shown to users. Demographic features (age, state, occupation,
income) can raise a score, but "this payee is from state X" is not a reason to warn anyone.
"""

from __future__ import annotations

import argparse
import glob
import json
from pathlib import Path

import pandas as pd

from train_mule import REASONS

# Features the model may use but the app never shows as a reason.
HIDDEN_REASONS = {
    "s_branch_prior_mule_rate", "s_sourced_by_prior_mule_rate",  # guilt by branch / channel
}
KNOWN_MULE_CODE = "known_mule"
FALLBACK_CODE = "pattern_match"
EXTRA_TEXT = {
    KNOWN_MULE_CODE: "Account already flagged as a mule by its bank",
    FALLBACK_CODE: "Account activity resembles past mule accounts",
}


def find_one(pattern: str) -> str | None:
    hits = sorted(glob.glob(pattern, recursive=True))
    return hits[0] if hits else None


def read_any(path: str) -> pd.DataFrame:
    return pd.read_csv(path) if path.endswith((".csv", ".csv.gz")) else pd.read_parquet(path)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--scores", default="/kaggle/working/mule_model/scores_eval.parquet")
    p.add_argument("--model", default="/kaggle/working/mule_model/model_mule.joblib")
    p.add_argument("--vpa", default=None, help="S5 vpa_directory (default: search /kaggle/input)")
    p.add_argument("--negative", default=None, help="negative_registry (default: search /kaggle/input)")
    p.add_argument("--no-negative", action="store_true", help="Don't add negative-registry VPAs")
    p.add_argument("--out", default="/kaggle/working/app_scores")
    p.add_argument("--demo-per-tier", type=int, default=5)
    args = p.parse_args()

    vpa_path = args.vpa or find_one("/kaggle/input/**/vpa_directory*.parquet")
    if not vpa_path:
        raise SystemExit("vpa_directory not found: pass --vpa")
    neg_path = None if args.no_negative else (args.negative or find_one("/kaggle/input/**/negative_registry*.parquet"))

    scores = pd.read_parquet(args.scores)
    # Most recent scored quarter per account.
    latest = (scores.sort_values("window_key").groupby("account_id", as_index=False).tail(1)
              .set_index("account_id"))

    vpas = read_any(vpa_path)[["vpa", "account_id", "bank_id"]]
    if neg_path:
        neg = read_any(neg_path)
        if {"vpa", "account_id"} <= set(neg.columns):
            neg = neg.dropna(subset=["vpa"])[["vpa", "account_id"]].assign(bank_id=None)
            vpas = pd.concat([vpas, neg], ignore_index=True)
    vpas["vpa"] = vpas["vpa"].astype(str).str.strip().str.lower()
    vpas = vpas.drop_duplicates("vpa")

    joined = vpas.join(latest, on="account_id", how="inner")
    if joined.empty:
        raise SystemExit("No VPA matched a scored account. Check that --scores and --vpa come from the same data.")

    def reasons(row) -> str:
        if row.tier == "LOW":
            return ""
        codes = [KNOWN_MULE_CODE] if row.prior_flagged == 1 else []
        feats = [f for f in str(row.reason_features or "").split("|") if f]
        codes += [f for f in feats if f in REASONS and f not in HIDDEN_REASONS]
        return "|".join(codes or [FALLBACK_CODE])

    out_df = pd.DataFrame({
        "vpa": joined["vpa"],
        "bank_id": joined["bank_id"].fillna(""),
        "score": joined["score"].round(6),
        "tier": joined["tier"],
        "known_mule": joined["prior_flagged"].astype(int),
        "reasons": joined.apply(reasons, axis=1),
        "window": joined["window_key"],
    })

    import joblib
    bundle = joblib.load(args.model)
    texts = {k: v for k, v in REASONS.items() if k not in HIDDEN_REASONS}
    texts.update(EXTRA_TEXT)
    meta = {
        "kind": "vajrasense-app-scores-v1",
        "model_created_utc": bundle.get("created_utc"),
        "cutoffs": bundle["cutoffs"],
        "windows": bundle.get("windows"),
        "validation": {k: bundle["metrics"]["validation"].get(k)
                       for k in ("average_precision", "roc_auc", "base_rate")},
        "reason_text": texts,
        # Each bank's menu: threshold -> mules caught / genuine accounts frozen (validation quarter).
        "bank_operating_points": bundle.get("bank_operating_points")
        or bundle["metrics"].get("bank_operating_points"),
        "rows": int(len(out_df)),
        "tiers": out_df["tier"].value_counts().to_dict(),
    }

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    out_df.to_csv(out / "app_scores.csv.gz", index=False)
    (out / "app_meta.json").write_text(json.dumps(meta, indent=2, default=str), encoding="utf-8")

    demo = []
    for tier in ("HIGH", "MEDIUM", "LOW"):
        t = out_df[(out_df.tier == tier) & (out_df.known_mule == 0)].sort_values("score", ascending=False)
        demo.append(t.head(args.demo_per_tier))
    known = out_df[out_df.known_mule == 1].head(args.demo_per_tier)
    demo_df = pd.concat(demo + [known], ignore_index=True)
    demo_df.assign(reason_text=demo_df["reasons"].map(
        lambda s: " | ".join(texts.get(c, c) for c in s.split("|") if c))).to_csv(out / "demo_payees.csv", index=False)

    print(f"{len(vpas):,} VPAs, {len(out_df):,} matched a scored account -> {out}")
    print(f"tiers: {meta['tiers']}; known mules: {int(out_df.known_mule.sum()):,}")


if __name__ == "__main__":
    main()
