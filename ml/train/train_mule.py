"""Train the VajraSense mule-account model (RBIH FIH26, D1 task 1) and export scores.

What it does, in order:
  1. Builds point-in-time features per account per window with DuckDB (features.py).
  2. Out-of-time validation that mirrors the leaderboard: train on earlier quarters, validate on a
     later quarter, metric = average precision (AP, the official metric). ROC-AUC is reported too.
  3. Optional ablation: AP as feature groups are added one at a time (the slide table).
  4. Calibrates scores (isotonic, on the validation quarter) and picks LOW / MEDIUM / HIGH cut-offs
     from validation precision and the friction budget.
  5. Refits on train + validation, scores the evaluation quarters, writes reasons (TreeSHAP),
     the submission CSV and a model bundle for the backend.

Run (Kaggle notebook, from ml/train):
    python train_mule.py --mode lite                 # D5 + S5, quick first run
    python train_mule.py --mode full --ablation      # D1 + D3 + D4 + S5

Everything is written to --out (default /kaggle/working/mule_model). Read report.md first.

Labels (read before trusting any number):
  * Positive = account flagged by its bank (mule_flags) during the window or within
    --label-lag-days after it. Flags are incomplete and late, so "unflagged" is not "clean".
  * Accounts flagged before a window starts are known mules at that point: they are left out of
    training rows (they would teach the model that known mules are not re-flagged) and handled by
    --prior-flag-policy when scoring.
  * Flags land within about two weeks of the activity burst (04_labels_time, section E), so the
    default lag is 30 days and the most recent quarter (Jul-Sep 2025) is the validation window.
  * Every account is flagged at most once. Whether the leaderboard counts accounts flagged before
    Oct 2025 as positive is not stated, so the run writes one submission file per policy.
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "explore"))
sys.path.insert(0, str(HERE))

from common import Ctx, base_parser  # noqa: E402
from features import GROUPS, FeatureBuilder, Window, parse_window  # noqa: E402

ID_COLS = ["account_id", "window_key", "label", "prior_flagged"]

# Plain-language reasons for the top SHAP contributors (customer-facing text lives in the app).
REASONS = {
    "w_passthrough_1d": "Money received is sent out again the same day",
    "w_passthrough_2d": "Money received is sent out again within two days",
    "w_days_in_out_80": "Many days where most incoming money left the same day",
    "w_out_in_ratio": "Outgoing money almost equals incoming money",
    "w_cp_in": "Money received from many different payers",
    "w_cr_per_payer": "Many small payments from different payers",
    "w_cash_dr_share": "Incoming money is withdrawn as cash",
    "w_sum_cr": "Unusually large amount received",
    "w_cr_per_day": "High daily inflow",
    "w_max_daily_cr": "A very large single-day inflow",
    "w_night_share": "Activity late at night",
    "w_low_balance_share": "Balance is emptied after transactions",
    "w_upi_cr_share": "Inflow mostly through UPI",
    "w_round_cr_share": "Many round-number payments received",
    "r_cr_per_day_vs_hist": "Inflow far above this account's own history",
    "r_tx_per_day_vs_hist": "Activity far above this account's own history",
    "r_payers_vs_hist": "Many more payers than before",
    "r_new_payer_share": "Most payers are new to this account",
    "r_dormant_days_before_window": "Account was dormant, then suddenly active",
    "h_no_history": "No earlier activity on this account",
    "s_account_age_days": "Recently opened account",
    "s_sourced_by_prior_mule_rate": "Opened through a channel with past mule accounts",
    "s_branch_prior_mule_rate": "Branch with past mule accounts",
    "c_same_pan_prior_mules": "Same person holds an account already flagged as a mule",
    "c_mobile_records": "Mobile number shared by several customers",
    "c_address_records": "Address shared by several customers",
    "c_pan_banks": "Same person holds accounts at several banks",
    "p_alerts": "Earlier monitoring alerts on this account",
    "p_liens": "Earlier liens or freezes on this account",
    "p_complaints": "Earlier complaints linked to this account",
    "p_negative_registry": "Listed in the negative registry",
    "g_payers_shared_with_mules_w": "Shares payers with known mule accounts",
    "g_payees_shared_with_mules_w": "Sends money to the same accounts as known mules",
    "g_payees_shared_with_mules_n": "Sends money to the same accounts as known mules",
    "g_payers_shared_with_mules_n": "Shares payers with known mule accounts",
    "d_max_customers_per_device": "Device shared by several customers",
    "d_recent_bindings": "Recently bound to a new device",
    "d_mobile_changes_90d": "Registered mobile number changed recently",
    "d_active_call_flag_share": "Sessions during active phone calls",
    "d_screen_share_flag_share": "Screen sharing during sessions",
    "d_sessions": "Unusually many app sessions",
    "d_session_devices": "Used from several devices",
    "h_cp_in": "Money received from many different payers over six months",
    "w_sum_dr": "Unusually large amount sent out",
    "w_cash_dr_amt": "Large cash withdrawals",
    "w_n_cr": "Many incoming payments",
    "w_max_cr": "A very large single payment received",
    "l_layer": "Receives money that came out of a known mule account (mule chain)",
    "l_in_from_seeds_amt": "Receives money directly from known or reported mule accounts",
    "l_in_from_seeds_n": "Paid by several known or reported mule accounts",
    "l_in_from_known_mules_n": "Paid by accounts already flagged as mules",
    "l_in_from_layers_share": "Most incoming money comes from a mule chain",
    "l_out_to_seeds_amt": "Sends money to known or reported mule accounts",
    "l_out_to_seeds_share": "Most outgoing money goes to known or reported mule accounts",
    "l_payees_shared_with_seeds_w": "Pays the same UPI IDs as known mule accounts, across banks",
    "l_reported_by_victims": "Its UPI ID was named in scam reports",
}

LGB_PARAMS = {
    "objective": "binary",
    "metric": "average_precision",
    "learning_rate": 0.03,
    "num_leaves": 63,
    "min_child_samples": 100,
    "feature_fraction": 0.7,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 5.0,
    "max_cat_to_onehot": 8,
    "cat_smooth": 20,
    "verbose": -1,
}


def log(msg: str) -> None:
    print(f"{datetime.now():%H:%M:%S} {msg}", flush=True)


# --------------------------------------------------------------------------- features


def relabel(fb: FeatureBuilder, w: Window, df: pd.DataFrame, lag: int) -> pd.DataFrame:
    """Recompute the label column (flagged in the window or within `lag` days after it)."""
    fb.prepare()
    lag_end = w.sql(w.end + timedelta(days=lag))
    pos = fb.ctx.con.execute(
        f"SELECT account_id FROM flags WHERE flag_date >= {w.sql(w.start)} AND flag_date < {lag_end}"
    ).df()["account_id"]
    df = df.copy()
    df["label"] = df["account_id"].isin(set(pos)).astype("int32")
    return df


def load_or_build(fb: FeatureBuilder, w: Window, labels: bool, lag: int, cache: Path, rebuild: bool) -> pd.DataFrame:
    path = cache / f"{fb.ctx.mode}_{w.key}_h{fb.history_days}{'_l' + str(lag) if labels else ''}.parquet"
    if path.exists() and not rebuild:
        log(f"[{w.key}] cached {path.name}")
        return pd.read_parquet(path)
    if labels and not rebuild:
        # Same window cached with another label lag: features are identical, only the label differs.
        other = sorted(cache.glob(f"{fb.ctx.mode}_{w.key}_h{fb.history_days}_l*.parquet"))
        if other:
            df = relabel(fb, w, pd.read_parquet(other[0]), lag)
            log(f"[{w.key}] reused {other[0].name}, relabelled with lag {lag}d: {int(df['label'].sum()):,} positives")
            df.to_parquet(path, index=False)
            return df
    df = fb.build(w, with_labels=labels, label_lag_days=lag)
    df.to_parquet(path, index=False)
    return df


def prepare_matrix(frames: list[pd.DataFrame]) -> tuple[list[str], dict[str, list[str]]]:
    """Feature columns present in every frame, and fixed category levels for string columns."""
    common_cols = set.intersection(*(set(f.columns) for f in frames)) - set(ID_COLS)
    feats = sorted(common_cols)
    cats: dict[str, list[str]] = {}
    for c in feats:
        if any(pd.api.types.is_object_dtype(f[c]) or pd.api.types.is_string_dtype(f[c]) for f in frames):
            levels = pd.concat([f[c].astype("string") for f in frames]).dropna().value_counts()
            cats[c] = list(levels[levels >= 20].index.astype(str))  # rare levels -> NaN
    return feats, cats


def to_x(df: pd.DataFrame, feats: list[str], cats: dict[str, list[str]]) -> pd.DataFrame:
    x = df[feats].copy()
    for c in feats:
        if c in cats:
            x[c] = pd.Categorical(x[c].astype("string").astype(object), categories=cats[c])
        else:
            x[c] = pd.to_numeric(x[c], errors="coerce").astype("float32")
    return x


# --------------------------------------------------------------------------- metrics


def evaluate(y: np.ndarray, s: np.ndarray) -> dict:
    from sklearn.metrics import average_precision_score, roc_auc_score

    out = {"rows": int(len(y)), "positives": int(y.sum()), "base_rate": float(y.mean()) if len(y) else None}
    if y.sum() == 0 or y.sum() == len(y):
        out["note"] = "only one class present - metrics undefined"
        return out
    out["average_precision"] = float(average_precision_score(y, s))
    out["roc_auc"] = float(roc_auc_score(y, s))
    out["ap_lift_over_random"] = out["average_precision"] / out["base_rate"]
    order = np.argsort(-s)
    for frac in (0.001, 0.005, 0.01, 0.05):
        k = max(1, int(len(s) * frac))
        top = y[order[:k]]
        out[f"precision_top_{frac:.1%}"] = float(top.mean())
        out[f"recall_top_{frac:.1%}"] = float(top.sum() / y.sum())
    return out


def choose_cutoffs(y: np.ndarray, p: np.ndarray, high_precision: float, friction_budget: float) -> dict:
    """HIGH: lowest threshold whose precision >= high_precision. MEDIUM: warn at most
    friction_budget of genuine (label 0) accounts. Both chosen on calibrated validation scores."""
    neg = p[y == 0]
    medium = float(np.quantile(neg, 1 - friction_budget)) if len(neg) else 0.5
    order = np.argsort(-p)
    ps, ys = p[order], y[order]
    tp = np.cumsum(ys)
    prec = tp / np.arange(1, len(ys) + 1)
    # Isotonic scores come in tied steps and "p >= th" takes a whole step, so only the
    # last position of each step is a threshold that can actually be applied.
    step_end = np.append(ps[1:] != ps[:-1], True)
    ok = np.where((prec >= high_precision) & step_end)[0]
    if len(ok):
        high = float(ps[ok.max()])
    else:
        high = float(ps[0]) if len(ps) else 0.9
    high = max(high, medium)

    def at(th: float) -> dict:
        sel = p >= th
        return {"threshold": th, "precision": float(y[sel].mean()) if sel.any() else None,
                "recall": float(y[sel].sum() / max(y.sum(), 1)),
                "genuine_warned_share": float((sel & (y == 0)).sum() / max((y == 0).sum(), 1)),
                "accounts_flagged_share": float(sel.mean())}

    return {"high": at(high), "medium": at(medium),
            "rule": f"HIGH if precision >= {high_precision:.0%} on validation; "
                    f"MEDIUM warns at most {friction_budget:.1%} of unflagged accounts"}


# Genuine accounts a bank is willing to freeze by mistake (share of its unflagged accounts).
FP_TARGETS = (0.0005, 0.001, 0.002, 0.005, 0.01)


def operating_points(y: np.ndarray, p: np.ndarray, banks: np.ndarray | None) -> dict:
    """Each bank picks its own mule threshold. For every bank (and all banks together), what each
    choice costs and buys on the validation quarter: threshold on the calibrated score, mules caught,
    precision, and genuine accounts frozen per 10,000. Thresholds come from that bank's own genuine
    accounts, so a bank with cleaner traffic gets a lower threshold for the same false-positive budget."""
    groups = {"ALL": np.ones(len(y), bool)}
    if banks is not None:
        for b in pd.unique(banks[~pd.isna(banks)]):
            groups[str(b)] = banks == b
    out = {}
    for name, m in groups.items():
        yb, pb = y[m], p[m]
        neg = pb[yb == 0]
        if not len(neg) or not yb.sum():
            continue
        rows, prev = [], np.inf
        for t in FP_TARGETS:
            th = min(float(np.quantile(neg, 1 - t)), prev)  # a bigger budget never raises the bar
            sel = pb >= th
            # Isotonic scores are stepped: if a whole step sits on the threshold, step up past it.
            if ((sel & (yb == 0)).sum() / len(neg)) > 1.5 * t and (pb > th).any():
                sel = pb > th
            if sel.any():
                th = float(pb[sel].min())  # report the score that is actually applied
            prev = th
            rows.append({"fp_target": t, "threshold": th,
                         "recall": float(yb[sel].sum() / yb.sum()),
                         "precision": float(yb[sel].mean()) if sel.any() else None,
                         "fp_per_10k_genuine": float(1e4 * (sel & (yb == 0)).sum() / (yb == 0).sum()),
                         "frozen_per_10k_accounts": float(1e4 * sel.mean())})
        out[name] = {"accounts": int(m.sum()), "mules": int(yb.sum()), "points": rows}
    return out


# --------------------------------------------------------------------------- training


def train(xtr, ytr, xva, yva, rounds: int, seed: int):
    import lightgbm as lgb

    params = {**LGB_PARAMS, "seed": seed}
    dtr = lgb.Dataset(xtr, ytr, free_raw_data=False)
    dva = lgb.Dataset(xva, yva, reference=dtr, free_raw_data=False)
    model = lgb.train(params, dtr, num_boost_round=rounds, valid_sets=[dva], valid_names=["valid"],
                      callbacks=[lgb.early_stopping(150, verbose=False), lgb.log_evaluation(200)])
    return model


def top_reasons(model, x: pd.DataFrame, k: int = 3) -> list[list[str]]:
    contrib = model.predict(x, pred_contrib=True)[:, :-1]  # last column = bias
    names = np.array(x.columns)
    out = []
    for row in contrib:
        idx = [i for i in np.argsort(-row)[: k * 2] if row[i] > 0][:k]
        out.append([names[i] for i in idx])
    return out


def main() -> None:
    p = base_parser(__doc__)
    p.set_defaults(out=os.environ.get("VAJRA_MODEL_OUT", "/kaggle/working/mule_model"))
    p.add_argument("--train-windows", default="2024-10-01:2024-12-31,2025-01-01:2025-03-31,2025-04-01:2025-06-30",
                   help="Comma-separated start:end (inclusive) training windows")
    p.add_argument("--valid-window", default="2025-07-01:2025-09-30")
    p.add_argument("--eval-windows", default="2025-10-01:2025-12-31,2026-01-01:2026-03-31",
                   help="Windows to score for the submission (public, private)")
    p.add_argument("--label-lag-days", type=int, default=30,
                   help="Flags dated up to this many days after a window still count for it")
    p.add_argument("--history-days", type=int, default=180)
    p.add_argument("--rounds", type=int, default=3000)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--seeds", type=int, default=3,
                   help="Average this many models with different seeds (analyse_errors: +0.016 AP, fewer false positives)")
    p.add_argument("--ablation", action="store_true", help="Also train one model per cumulative feature group")
    p.add_argument("--high-precision", type=float, default=0.5)
    p.add_argument("--friction-budget", type=float, default=0.005)
    p.add_argument("--prior-flag-policy", choices=["top", "model"], default="top",
                   help="top: accounts flagged before the window rank above all others; model: use the model score")
    p.add_argument("--no-refit", action="store_true", help="Score with the train-only model (calibration matches exactly)")
    p.add_argument("--rebuild", action="store_true", help="Ignore cached feature files")
    args = p.parse_args()

    t_start = time.time()
    ctx = Ctx(args)
    out = ctx.out_dir
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    if ctx.missing:
        log(f"WARNING: datasets not found for this mode: {ctx.missing} (pass --root KEY=PATH)")
    fb = FeatureBuilder(ctx, history_days=args.history_days, log=log)

    train_ws = [parse_window(s) for s in args.train_windows.split(",") if s]
    valid_w = parse_window(args.valid_window)
    eval_ws = [parse_window(s) for s in args.eval_windows.split(",") if s]

    tr_frames = [load_or_build(fb, w, True, args.label_lag_days, cache, args.rebuild) for w in train_ws]
    va = load_or_build(fb, valid_w, True, args.label_lag_days, cache, args.rebuild)
    ev_frames = [load_or_build(fb, w, False, args.label_lag_days, cache, args.rebuild) for w in eval_ws]

    window_stats = []
    for f in tr_frames + [va]:
        window_stats.append({"window": f["window_key"].iloc[0] if len(f) else "?", "accounts": len(f),
                             "prior_flagged_excluded": int(f["prior_flagged"].sum()),
                             "positives": int(f.loc[f.prior_flagged == 0, "label"].sum()),
                             "base_rate": float(f.loc[f.prior_flagged == 0, "label"].mean()) if len(f) else None})
    log(f"windows: {window_stats}")

    tr = pd.concat(tr_frames, ignore_index=True)
    tr = tr[tr.prior_flagged == 0]
    va_fit = va[va.prior_flagged == 0]
    if tr.label.sum() < 5 or va_fit.label.sum() < 5:
        raise SystemExit(f"Too few positives (train {int(tr.label.sum())}, valid {int(va_fit.label.sum())}). "
                         "Check the windows and --label-lag-days against 04_labels_time.md.")

    feats, cats = prepare_matrix(tr_frames + [va] + ev_frames)
    log(f"{len(feats)} features ({len(cats)} categorical); skipped groups: {fb.skipped or 'none'}")
    xtr, ytr = to_x(tr, feats, cats), tr.label.to_numpy()
    xva, yva = to_x(va_fit, feats, cats), va_fit.label.to_numpy()

    # ---------------------------------------------------------------- main model
    log("training on train windows, early stopping on the validation window (AP)")
    models, iters = [], []
    for k in range(max(1, args.seeds)):
        if k:
            log(f"seed {k + 1} of {args.seeds}")
        m = train(xtr, ytr, xva, yva, args.rounds, args.seed + k)
        models.append(m)
        iters.append(m.best_iteration or m.current_iteration())
    model, best_iter = models[0], iters[0]
    raw_va = np.mean([m.predict(xva, num_iteration=i) for m, i in zip(models, iters)], axis=0)
    metrics = {"validation": evaluate(yva, raw_va), "best_iteration": best_iter, "seeds": len(models),
               "best_iterations": iters}
    log(f"validation: {json.dumps({k: round(v, 4) if isinstance(v, float) else v for k, v in metrics['validation'].items()})}")

    if "s_bank_id" in va_fit:
        metrics["validation_by_bank"] = {
            str(b): evaluate(yva[(va_fit.s_bank_id == b).to_numpy()], raw_va[(va_fit.s_bank_id == b).to_numpy()])
            for b in va_fit.s_bank_id.dropna().unique()}

    # ---------------------------------------------------------------- ablation
    ablation = []
    if args.ablation:
        order = ["w_", "h_", "r_", "s_", "c_", "p_", "g_", "l_", "d_"]
        for i in range(1, len(order) + 1):
            prefixes = tuple(order[:i])
            cols = [c for c in feats if c.startswith(prefixes)]
            if not cols or (ablation and len(cols) == ablation[-1]["features"]):
                continue
            log(f"ablation: {' + '.join(GROUPS[p_] for p_ in prefixes)} ({len(cols)} features)")
            m = train(xtr[cols], ytr, xva[cols], yva, args.rounds, args.seed)
            s = m.predict(xva[cols], num_iteration=m.best_iteration or m.current_iteration())
            r = evaluate(yva, s)
            ablation.append({"groups": " + ".join(GROUPS[p_] for p_ in prefixes), "features": len(cols),
                             "average_precision": r.get("average_precision"), "roc_auc": r.get("roc_auc")})
        metrics["ablation"] = ablation

    # ---------------------------------------------------------------- calibration + cut-offs
    from sklearn.isotonic import IsotonicRegression

    calibrator = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0).fit(raw_va, yva)
    cal_va = calibrator.predict(raw_va)
    cutoffs = choose_cutoffs(yva, cal_va, args.high_precision, args.friction_budget)
    metrics["cutoffs"] = cutoffs
    log(f"cut-offs: HIGH >= {cutoffs['high']['threshold']:.4f}  MEDIUM >= {cutoffs['medium']['threshold']:.4f}")
    metrics["bank_operating_points"] = operating_points(
        yva, cal_va, va_fit["s_bank_id"].astype("string").to_numpy() if "s_bank_id" in va_fit else None)

    # ---------------------------------------------------------------- refit + score eval windows
    finals = [lambda x, m=m, i=i: m.predict(x, num_iteration=i) for m, i in zip(models, iters)]
    final = model
    boosters = models
    if not args.no_refit:
        log(f"refitting {len(models)} model(s) on train + validation windows")
        import lightgbm as lgb

        xall = pd.concat([xtr, xva], ignore_index=True)
        yall = np.concatenate([ytr, yva])
        dall = lgb.Dataset(xall, yall, free_raw_data=False)
        boosters = []
        for k, it in enumerate(iters):
            rounds = max(int(it * (1 + len(yva) / max(len(ytr), 1))), 50)
            log(f"  model {k + 1}: {len(yall):,} rows, {rounds} rounds (no progress output; a few minutes)")
            boosters.append(lgb.train({**LGB_PARAMS, "seed": args.seed + k}, dall, num_boost_round=rounds))
        final = boosters[0]
        finals = [lambda x, b=b: b.predict(x) for b in boosters]
        log("  refit done")

    scored = []
    for f in ev_frames:
        if not len(f):
            continue
        key = f.window_key.iloc[0]
        x = to_x(f, feats, cats)
        raw = np.mean([pred(x) for pred in finals], axis=0)
        cal = calibrator.predict(raw)
        tier = np.where(cal >= cutoffs["high"]["threshold"], "HIGH",
                        np.where(cal >= cutoffs["medium"]["threshold"], "MEDIUM", "LOW"))
        if args.prior_flag_policy == "top":
            tier = np.where(f.prior_flagged.to_numpy() == 1, "HIGH", tier)
        # SHAP reasons explain what pushed a score up; on a LOW score they are noise, not warnings.
        # TreeSHAP is slow (all rows x all trees), so compute it only for the warned accounts.
        warned = np.flatnonzero(tier != "LOW")
        log(f"[{key}] scored {len(f):,} accounts; reasons for {len(warned):,} MEDIUM/HIGH")
        feat_txt, reason_txt = np.full(len(f), "", dtype=object), np.full(len(f), "", dtype=object)
        for start in range(0, len(warned), 20_000):
            idx = warned[start:start + 20_000]
            for i, r in zip(idx, top_reasons(final, x.iloc[idx])):
                feat_txt[i] = "|".join(r)
                reason_txt[i] = "|".join(REASONS.get(c, c) for c in r)
        df = pd.DataFrame({"account_id": f.account_id.values, "window_key": f.window_key.values,
                           "raw_score": raw, "score": cal, "tier": tier,
                           "prior_flagged": f.prior_flagged.values,
                           "reason_features": feat_txt, "reasons": reason_txt})
        scored.append(df)
    scores = pd.concat(scored, ignore_index=True) if scored else pd.DataFrame()
    if len(scores):
        scores.to_parquet(out / "scores_eval.parquet", index=False)

    # Submission: one score per account; max over the evaluation windows. Ranking only matters for AP.
    # UPLOAD prior_bottom. Accounts are never flagged twice, and the public board's numbers fix its
    # positive rate: precision_top1% x 1% / recall_top1% = 0.27% of accounts for every team on
    # 5 Dec 2025 - one quarter's new flags. Known mules (~0.6% of accounts) would push that above
    # 0.6%, so they are negatives there and ranking them first fills the top with false positives.
    #   prior_bottom - known mules last       (the board labels "newly flagged in the window")
    #   prior_model  - model score only
    #   prior_top    - known mules first      (what the app does: a known mule is HIGH risk to pay)
    if len(scores):
        scope = None
        if ctx.table("sub_mule") is not None:
            ctx.need("sub_mule")
            scope = ctx.con.execute("SELECT DISTINCT account_id FROM v_sub_mule").df()
        prior = (scores["prior_flagged"] == 1).to_numpy()
        for name, shift in (("top", 1.0), ("model", 0.0), ("bottom", -1.0)):
            ranked = scores.assign(s=scores["raw_score"] + np.where(prior, shift, 0.0))
            sub = ranked.groupby("account_id", as_index=False)["s"].max().rename(columns={"s": "score"})
            if scope is not None:
                sub = scope.merge(sub, on="account_id", how="left").fillna({"score": 0.0})
            sub["score"] = ((sub["score"] + 1.0) / 3.0).round(8)  # shifted range [-1, 2] -> [0, 1], same order
            sub.to_csv(out / f"submission_mule_accounts_prior_{name}.csv", index=False)
            if name == args.prior_flag_policy:
                sub.to_csv(out / "submission_mule_accounts.csv", index=False)
        log("leaderboard: upload submission_mule_accounts_prior_bottom.csv (known mules are not positives there)")
        if scope is not None:
            missing = (~scope.account_id.isin(scores.account_id)).sum()
            log(f"submission scope {len(scope):,} accounts; {missing:,} had no features (score 0); "
                f"{int(scores.loc[prior, 'account_id'].nunique()):,} flagged before their window")

    # ---------------------------------------------------------------- save model + report
    import joblib

    imp = pd.DataFrame({"feature": final.feature_name(),
                        "gain": final.feature_importance("gain"),
                        "splits": final.feature_importance("split")}).sort_values("gain", ascending=False)
    imp.to_csv(out / "feature_importance.csv", index=False)

    bundle = {
        "kind": "vajrasense-mule-v1",
        "created_utc": datetime.now(timezone.utc).isoformat(),
        "booster": final.model_to_string(),
        "boosters": [b.model_to_string() for b in boosters],  # average their predictions
        "feature_cols": feats,
        "categories": cats,
        "calibrator": calibrator,
        "cutoffs": {"high": cutoffs["high"]["threshold"], "medium": cutoffs["medium"]["threshold"]},
        "bank_operating_points": metrics.get("bank_operating_points", {}),
        "metrics": metrics,
        "windows": {"train": args.train_windows, "valid": args.valid_window, "eval": args.eval_windows,
                    "label_lag_days": args.label_lag_days, "history_days": args.history_days},
        "reasons": REASONS,
        "refit": not args.no_refit,
    }
    joblib.dump(bundle, out / "model_mule.joblib")
    (out / "metrics.json").write_text(json.dumps({"windows": window_stats, "skipped_groups": fb.skipped,
                                                  **metrics}, indent=2, default=str), encoding="utf-8")
    write_report(out, args, window_stats, metrics, imp, fb.skipped, scores, time.time() - t_start)
    log(f"done in {time.time() - t_start:.0f}s -> {out}")


def write_report(out: Path, args, windows, metrics, imp, skipped, scores, secs) -> None:
    v = metrics["validation"]

    def f(x, pct=False):
        if x is None:
            return "-"
        return f"{x:.2%}" if pct else f"{x:.4f}"

    lines = [
        "# Mule-account model: validation report", "",
        f"_mode {args.mode} | train {args.train_windows} | valid {args.valid_window} | label lag {args.label_lag_days}d "
        f"| history {args.history_days}d | {secs:.0f}s_", "",
        "## Headline (validation window, out of time)", "",
        "| Metric | Value |", "|---|---|",
        f"| Average precision (official metric) | **{f(v.get('average_precision'))}** |",
        f"| Base rate (= AP of a random ranking) | {f(v.get('base_rate'), True)} |",
        f"| AP lift over random | {v.get('ap_lift_over_random', 0):.1f}x |",
        f"| ROC-AUC | {f(v.get('roc_auc'))} |",
        f"| Precision / recall in top 1% | {f(v.get('precision_top_1.0%'), True)} / {f(v.get('recall_top_1.0%'), True)} |",
        f"| Best iteration | {metrics['best_iteration']} |", "",
        "Labels are bank flags (incomplete, late). Unflagged accounts in the top of the ranking may be real "
        "mules the banks have not flagged; inspect some before calling them false positives.", "",
        "## Windows", "", "| window | accounts | prior flagged (excluded) | positives | base rate |", "|---|---|---|---|---|",
    ]
    for w in windows:
        lines.append(f"| {w['window']} | {w['accounts']:,} | {w['prior_flagged_excluded']:,} | {w['positives']:,} | "
                     f"{f(w['base_rate'], True)} |")
    c = metrics["cutoffs"]
    lines += ["", "## Cut-offs for the app (calibrated score, chosen on validation)", "", c["rule"], "",
              "| Tier | Score >= | Precision | Recall | Genuine accounts warned | Accounts in tier or above |",
              "|---|---|---|---|---|---|"]
    for t in ("high", "medium"):
        r = c[t]
        lines.append(f"| {t.upper()} | {r['threshold']:.4f} | {f(r['precision'], True)} | {f(r['recall'], True)} | "
                     f"{f(r['genuine_warned_share'], True)} | {f(r['accounts_flagged_share'], True)} |")
    if c["high"]["threshold"] <= c["medium"]["threshold"]:
        lines += ["", "_HIGH and MEDIUM collapsed to one threshold: the calibrated scores are too coarse at this "
                  "point (few validation positives, or precision never reaches the target). Lower "
                  "--high-precision or use more validation data before using three tiers._"]
    ops = metrics.get("bank_operating_points") or {}
    if ops:
        lines += ["", "## Each bank picks its own threshold", "",
                  "A score at or above the bank's threshold means the bank treats the account as a mule and "
                  "freezes its debits for the period it chooses (1-2 hours). Rows: how many genuine accounts the "
                  "bank accepts freezing by mistake. FP/10k = genuine accounts frozen per 10,000 genuine accounts.", "",
                  "| bank | accounts | mules | genuine frozen budget | threshold | mules caught | precision | FP/10k | frozen/10k accounts |",
                  "|---|---|---|---|---|---|---|---|---|"]
        for b, d in ops.items():
            for r in d["points"]:
                lines.append(f"| {b} | {d['accounts']:,} | {d['mules']:,} | {r['fp_target']:.2%} | {r['threshold']:.4f} | "
                             f"{f(r['recall'], True)} | {f(r['precision'], True)} | {r['fp_per_10k_genuine']:.1f} | "
                             f"{r['frozen_per_10k_accounts']:.1f} |")
    if metrics.get("ablation"):
        lines += ["", "## Ablation (validation AP as feature groups are added)", "",
                  "| Feature groups | Features | AP | ROC-AUC |", "|---|---|---|---|"]
        for a in metrics["ablation"]:
            lines.append(f"| {a['groups']} | {a['features']} | {f(a['average_precision'])} | {f(a['roc_auc'])} |")
    if metrics.get("validation_by_bank"):
        lines += ["", "## Validation by bank", "", "| bank | rows | positives | AP | ROC-AUC |", "|---|---|---|---|---|"]
        for b, r in metrics["validation_by_bank"].items():
            lines.append(f"| {b} | {r['rows']:,} | {r['positives']:,} | {f(r.get('average_precision'))} | {f(r.get('roc_auc'))} |")
    lines += ["", "## Top features (gain)", "", "| feature | gain | splits |", "|---|---|---|"]
    for _, r in imp.head(25).iterrows():
        lines.append(f"| {r.feature} | {r.gain:,.0f} | {r.splits:,} |")
    lines += ["", "**Check before trusting:** a single feature with most of the gain, or AP far above the base rate on "
              "the first try, usually means leakage. Look at that feature's definition and dates.", ""]
    if skipped:
        lines += ["## Feature groups skipped", ""] + [f"- {k}: {v}" for k, v in skipped.items()] + [""]
    if len(scores):
        lines += ["## Evaluation windows scored", "",
                  "| window | accounts | HIGH | MEDIUM | LOW |", "|---|---|---|---|---|"]
        for wk, g in scores.groupby("window_key"):
            vc = g.tier.value_counts()
            lines.append(f"| {wk} | {len(g):,} | {vc.get('HIGH', 0):,} | {vc.get('MEDIUM', 0):,} | {vc.get('LOW', 0):,} |")
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
