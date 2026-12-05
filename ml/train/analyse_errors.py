"""Where do the mule model's false positives come from, and what reduces them? Evidence, not guesses.

Runs on the feature cache that train_mule.py writes (no raw data needed), so it works on the lite
cache locally and on the full cache on Kaggle. Every experiment uses the same out-of-time protocol:
rounds are chosen by early stopping on the last training quarter, the model is refit on all
training quarters with that many rounds, and only then scored on the validation quarter. The
validation quarter is never used to tune anything.

Questions it answers (written to errors_report.md):
  1. Feature sets: does each group earn its place? Do demographics (age, state, occupation,
     income, branch / sourcing mule rates) add signal, or only false positives and bias?
  2. Seed averaging: does averaging several models make the top of the ranking cleaner?
  3. Banks: what does one global threshold do to each bank's false positives, and what does each
     bank give up or gain with its own threshold? (Banks set their own mule thresholds.)
  4. Who are the false positives at the top, and how many are flagged by their bank later anyway
     (labels are late and incomplete, so some "false positives" are early catches)?

Run (from ml/train):
    python analyse_errors.py --cache ../../../kaggle_outputs/mule_model/cache --mode lite --lag 90
    python analyse_errors.py --cache /kaggle/working/mule_model/cache --mode full --lag 30 \
        --train 20241001_20250101,20250101_20250401,20250401_20250701 --valid 20250701_20251001
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import pandas as pd

from train_mule import ID_COLS, LGB_PARAMS, evaluate, prepare_matrix, to_x

DEMOGRAPHIC = [
    "c_age_years", "c_gender", "c_state", "c_occupation", "c_income_band", "c_declared_annual_income",
    "c_rural_urban", "c_preferred_language",
    # Location proxies: a branch's or sourcing channel's past mule rate says where someone banks,
    # not what the account does.
    "s_branch_prior_mule_rate", "s_sourced_by_prior_mule_rate",
]
BEHAVIOUR_PREFIXES = ("w_", "r_", "h_", "g_", "d_", "p_")
PROFILE_COLS = [
    "w_passthrough_1d", "w_out_in_ratio", "w_cp_in", "w_cp_out", "w_sum_cr", "w_n_cr", "w_cr_per_payer",
    "w_cash_dr_share", "w_night_share", "r_cr_per_day_vs_hist", "r_new_payer_share",
    "r_dormant_days_before_window", "h_no_history", "s_account_age_days", "c_relationship_days",
    "g_payers_shared_with_mules_w", "d_sessions",
]


def log(msg: str) -> None:
    print(f"{time.strftime('%H:%M:%S')} {msg}", flush=True)


def load(cache: Path, mode: str, history: int, key: str, lag: int | None) -> pd.DataFrame:
    name = f"{mode}_{key}_h{history}" + (f"_l{lag}" if lag is not None else "") + ".parquet"
    path = cache / name
    if not path.exists():
        raise SystemExit(f"missing {path} - run train_mule.py with these windows first")
    df = pd.read_parquet(path)
    if lag is not None:
        df = df[df["prior_flagged"] != 1]  # known mules are not training / validation rows
    return df.reset_index(drop=True)


def fit_predict(train_frames, valid, feats, cats, seed=0, rounds_cap=4000):
    """Pick rounds on the last training quarter, refit on all training quarters, score valid."""
    import lightgbm as lgb

    params = {**LGB_PARAMS, "seed": seed}
    if len(train_frames) >= 2:
        fit_df, stop_df = pd.concat(train_frames[:-1]), train_frames[-1]
    else:
        only = train_frames[0].sample(frac=1.0, random_state=seed)
        cut = int(len(only) * 0.8)
        fit_df, stop_df = only.iloc[:cut], only.iloc[cut:]
    d_fit = lgb.Dataset(to_x(fit_df, feats, cats), fit_df["label"].astype(int))
    d_stop = lgb.Dataset(to_x(stop_df, feats, cats), stop_df["label"].astype(int), reference=d_fit)
    m = lgb.train(params, d_fit, rounds_cap, valid_sets=[d_stop],
                  callbacks=[lgb.early_stopping(150, verbose=False)])
    rounds = max(50, int(m.best_iteration * 1.1))  # a little more data in the refit
    full = pd.concat(train_frames)
    model = lgb.train(params, lgb.Dataset(to_x(full, feats, cats), full["label"].astype(int)), rounds)
    return model, model.predict(to_x(valid, feats, cats)), rounds


def fp_at_recall(y: np.ndarray, s: np.ndarray, recalls=(0.3, 0.5, 0.7)) -> dict:
    """For each recall target: threshold, precision and false positives per 10,000 genuine accounts."""
    order = np.argsort(-s)
    ys = y[order]
    tp = np.cumsum(ys)
    out = {}
    n_neg = max(int((y == 0).sum()), 1)
    for r in recalls:
        k = int(np.searchsorted(tp, np.ceil(r * y.sum()))) + 1
        fp = k - tp[k - 1]
        out[f"r{int(r * 100)}"] = {"threshold": float(s[order[k - 1]]), "precision": float(tp[k - 1] / k),
                                   "fp_per_10k_genuine": float(fp / n_neg * 1e4), "flagged": int(k)}
    return out


def summarise(name, y, s, rounds):
    ev = evaluate(y, s)
    return {"variant": name, "rounds": rounds, "ap": ev["average_precision"], "roc": ev["roc_auc"],
            "p_top_0.5%": ev["precision_top_0.5%"], "p_top_1%": ev["precision_top_1.0%"],
            "r_top_1%": ev["recall_top_1.0%"], **{k: v for k, v in fp_at_recall(y, s).items()}}


def per_bank(valid: pd.DataFrame, s: np.ndarray, fpr_target: float) -> pd.DataFrame:
    y = valid["label"].astype(int).to_numpy()
    glob = fp_at_recall(y, s, (0.5,))["r50"]["threshold"]
    rows = []
    for bank, idx in valid.groupby("s_bank_id").indices.items():
        yb, sb = y[idx], s[idx]
        neg = sb[yb == 0]
        sel = sb >= glob
        own = float(np.quantile(neg, 1 - fpr_target)) if len(neg) else np.inf
        sel_own = sb >= own
        rows.append({
            "bank": bank, "accounts": len(idx), "mules": int(yb.sum()), "base_rate_%": 100 * yb.mean(),
            "global_precision_%": 100 * yb[sel].mean() if sel.any() else np.nan,
            "global_recall_%": 100 * yb[sel].sum() / max(yb.sum(), 1),
            "global_fp_per_10k": 1e4 * (sel & (yb == 0)).sum() / max((yb == 0).sum(), 1),
            "own_threshold": own,
            "own_recall_%": 100 * yb[sel_own].sum() / max(yb.sum(), 1),
            "own_precision_%": 100 * yb[sel_own].mean() if sel_own.any() else np.nan,
        })
    return pd.DataFrame(rows).sort_values("accounts", ascending=False)


def fp_profile(valid: pd.DataFrame, s: np.ndarray, top_frac: float) -> pd.DataFrame:
    k = max(1, int(len(s) * top_frac))
    top = np.zeros(len(s), bool)
    top[np.argsort(-s)[:k]] = True
    y = valid["label"].astype(int).to_numpy()
    groups = {"top: flagged (TP)": top & (y == 1), "top: unflagged (FP)": top & (y == 0),
              "missed mules (FN)": ~top & (y == 1), "all genuine": y == 0}
    cols = [c for c in PROFILE_COLS if c in valid.columns]
    rows = {}
    for g, m in groups.items():
        part = valid.loc[m]
        r = {"n": int(m.sum())}
        for c in cols:
            r[c] = float(pd.to_numeric(part[c], errors="coerce").median())
        for c, lv in (("s_product_family", "CA"), ("s_product_family", "SA"), ("c_customer_type", "INDIVIDUAL")):
            if c in part:
                r[f"share {c}={lv}"] = float((part[c].astype("string") == lv).mean())
        rows[g] = r
    return pd.DataFrame(rows)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", type=Path, default=Path("/kaggle/working/mule_model/cache"))
    ap.add_argument("--mode", default="lite")
    ap.add_argument("--history", type=int, default=180)
    ap.add_argument("--lag", type=int, default=90, help="label lag of the cached labelled windows")
    ap.add_argument("--train", default="20241001_20250101,20250101_20250401")
    ap.add_argument("--valid", default="20250401_20250701")
    ap.add_argument("--late-train", default="20241001_20250101",
                    help="for the 'flagged later' check: train on this, validate on --late-valid")
    ap.add_argument("--late-valid", default="20250101_20250401")
    ap.add_argument("--later", default="20251001_20260101",
                    help="unlabelled scoring window whose prior_flagged shows flags up to its start")
    ap.add_argument("--seeds", type=int, default=5)
    ap.add_argument("--fpr-target", type=float, default=0.001, help="per-bank threshold: genuine accounts warned")
    ap.add_argument("--top-frac", type=float, default=0.005)
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args()
    out = args.out or args.cache.parent / "errors"
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    train_frames = [load(args.cache, args.mode, args.history, k, args.lag) for k in args.train.split(",")]
    valid = load(args.cache, args.mode, args.history, args.valid, args.lag)
    feats_all, cats = prepare_matrix(train_frames + [valid])
    yv = valid["label"].astype(int).to_numpy()
    log(f"train {sum(len(f) for f in train_frames):,} rows, valid {len(valid):,} rows, {yv.sum()} mules, "
        f"{len(feats_all)} features")

    # 1. feature sets
    variants = {
        "all features": feats_all,
        "no demographics / location": [f for f in feats_all if f not in DEMOGRAPHIC],
        "behaviour only (w r h g d p)": [f for f in feats_all if f.startswith(BEHAVIOUR_PREFIXES)],
    }
    results, preds = [], {}
    for name, feats in variants.items():
        log(f"variant: {name} ({len(feats)} features)")
        _, s, rounds = fit_predict(train_frames, valid, feats, cats)
        preds[name] = s
        results.append(summarise(name, yv, s, rounds))
        log(f"  AP {results[-1]['ap']:.4f}  FP/10k at 50% recall {results[-1]['r50']['fp_per_10k_genuine']:.1f}")

    # Keep the variant with the fewest false positives at 50% recall unless it costs > 2% relative AP.
    best_ap = max(r["ap"] for r in results)
    ok = [r for r in results if r["ap"] >= 0.98 * best_ap]
    chosen = min(ok, key=lambda r: r["r50"]["fp_per_10k_genuine"])["variant"]
    feats = variants[chosen]
    log(f"chosen for the next steps: {chosen}")

    # 2. seed averaging (rank average, so no single model's scale dominates)
    ranks = [pd.Series(preds[chosen]).rank(pct=True).to_numpy()]
    for seed in range(1, args.seeds):
        log(f"seed {seed}")
        _, s, rounds = fit_predict(train_frames, valid, feats, cats, seed=seed)
        ranks.append(pd.Series(s).rank(pct=True).to_numpy())
    s_bag = np.mean(ranks, axis=0)
    results.append(summarise(f"{chosen} + {args.seeds}-seed average", yv, s_bag, None))
    log(f"  AP {results[-1]['ap']:.4f}  FP/10k at 50% recall {results[-1]['r50']['fp_per_10k_genuine']:.1f}")
    final_s = s_bag if results[-1]["ap"] >= results[[r["variant"] for r in results].index(chosen)]["ap"] else preds[chosen]

    # 3. banks
    banks = per_bank(valid, final_s, args.fpr_target)
    within = valid.assign(s=final_s).groupby("s_bank_id")["s"].rank(pct=True).to_numpy()
    bank_rank_ap = evaluate(yv, within)["average_precision"]

    # 4a. profile of the top
    profile = fp_profile(valid, final_s, args.top_frac)

    # 4b. flagged later: train on an earlier quarter, see which top "false positives" in the next
    # quarter were flagged by their bank before the later window starts.
    late = {}
    try:
        lt = [load(args.cache, args.mode, args.history, k, args.lag) for k in args.late_train.split(",")]
        lv = load(args.cache, args.mode, args.history, args.late_valid, args.lag)
        later = pd.read_parquet(args.cache / f"{args.mode}_{args.later}_h{args.history}.parquet",
                                columns=["account_id", "prior_flagged"])
        later_flag = set(later.loc[later.prior_flagged == 1, "account_id"])
        seen_later = set(later.account_id)
        _, ls, _ = fit_predict(lt, lv, [f for f in feats if f in lv.columns], cats)
        ly = lv["label"].astype(int).to_numpy()
        k = max(1, int(len(ls) * args.top_frac))
        top = np.zeros(len(ls), bool)
        top[np.argsort(-ls)[:k]] = True
        fp_ids = lv.loc[top & (ly == 0), "account_id"]
        neg_ids = lv.loc[ly == 0, "account_id"]
        fp_seen = fp_ids[fp_ids.isin(seen_later)]
        neg_seen = neg_ids[neg_ids.isin(seen_later)]
        late = {
            "valid_quarter": args.late_valid, "top_frac": args.top_frac, "top_accounts": int(k),
            "top_false_positives": int(len(fp_ids)), "fp_still_active_later": int(len(fp_seen)),
            "fp_flagged_later": int(fp_seen.isin(later_flag).sum()),
            "fp_flagged_later_share": float(fp_seen.isin(later_flag).mean()) if len(fp_seen) else None,
            "genuine_flagged_later_share": float(neg_seen.isin(later_flag).mean()) if len(neg_seen) else None,
        }
    except SystemExit as e:
        late = {"skipped": str(e)}

    payload = {"chosen": chosen, "results": results, "bank_rank_ap": bank_rank_ap,
               "banks": banks.to_dict("records"), "profile": profile.to_dict(), "flagged_later": late,
               "seconds": round(time.time() - t0)}
    (out / "errors.json").write_text(json.dumps(payload, indent=2, default=float))
    write_report(out / "errors_report.md", args, payload, banks, profile)
    log(f"wrote {out / 'errors_report.md'} in {payload['seconds']}s")


def write_report(path: Path, args, p: dict, banks: pd.DataFrame, profile: pd.DataFrame) -> None:
    L = [f"# Mule model: where the false positives come from\n",
         f"_mode {args.mode} | train {args.train} | valid {args.valid} | label lag {args.lag}d | "
         f"rounds picked on the last training quarter, never on validation | {p['seconds']}s_\n",
         "## 1-2. Feature sets and seed averaging (validation quarter)\n",
         "FP/10k = genuine accounts wrongly flagged per 10,000 genuine accounts, at the threshold that "
         "catches that share of the mules.\n",
         "| variant | AP | ROC | prec. top 0.5% | prec. top 1% | recall top 1% | FP/10k @30% recall | FP/10k @50% | FP/10k @70% |",
         "|---|---|---|---|---|---|---|---|---|"]
    for r in p["results"]:
        L.append(f"| {r['variant']} | {r['ap']:.4f} | {r['roc']:.4f} | {r['p_top_0.5%']:.1%} | {r['p_top_1%']:.1%} | "
                 f"{r['r_top_1%']:.1%} | {r['r30']['fp_per_10k_genuine']:.1f} | {r['r50']['fp_per_10k_genuine']:.1f} | "
                 f"{r['r70']['fp_per_10k_genuine']:.1f} |")
    L.append(f"\nChosen for the rest of the report: **{p['chosen']}** (fewest false positives at 50% recall "
             f"within 2% of the best AP).\n")
    L.append("## 3. Banks set their own thresholds\n")
    L.append(f"Global threshold = the score that catches 50% of mules overall. 'Own threshold' = each bank "
             f"warns at most {args.fpr_target:.1%} of its genuine accounts.\n")
    L.append("| bank | accounts | mules | base rate | global: precision | global: recall | global: FP/10k | own: recall | own: precision |")
    L.append("|---|---|---|---|---|---|---|---|---|")
    for _, b in banks.iterrows():
        L.append(f"| {b['bank']} | {b['accounts']:,} | {b['mules']} | {b['base_rate_%']:.2f}% | {b['global_precision_%']:.1f}% | "
                 f"{b['global_recall_%']:.1f}% | {b['global_fp_per_10k']:.1f} | {b['own_recall_%']:.1f}% | {b['own_precision_%']:.1f}% |")
    L.append(f"\nAP if every bank ranks only its own accounts (within-bank percentile): {p['bank_rank_ap']:.4f}\n")
    L.append(f"## 4a. Who is at the top (top {args.top_frac:.1%} of the validation quarter), medians\n")
    try:
        L.append(profile.round(3).to_markdown())
    except ImportError:  # to_markdown needs the tabulate package
        L.append("```\n" + profile.round(3).to_string() + "\n```")
    L.append("\n## 4b. False positives that were flagged later\n")
    late = p["flagged_later"]
    if "skipped" in late:
        L.append(f"Skipped: {late['skipped']}")
    else:
        fl = late["fp_flagged_later_share"]
        gl = late["genuine_flagged_later_share"]
        L.append(f"Model trained on {args.late_train}, scored {late['valid_quarter']}. Of the "
                 f"{late['top_false_positives']} unflagged accounts in the top {args.top_frac:.1%}, "
                 f"{late['fp_still_active_later']} are still active in {args.later}; "
                 f"**{late['fp_flagged_later']} ({(fl or 0):.1%}) of those were flagged by their bank later**, "
                 f"against {(gl or 0):.2%} of all unflagged accounts. These are early catches the labels "
                 f"count as false positives.")
    path.write_text("\n".join(L) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
