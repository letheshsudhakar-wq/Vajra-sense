# Mule-account model (RBIH FIH26, D1 task 1)

`train_mule.py` trains the payee risk model behind VajraSense. It's validated the way the
leaderboard scores it: out of time, with **average precision** as the main metric.

**Run `ml/explore` first and read its reports.** The defaults below assume what the data cards
say. The reports tell you whether those assumptions hold: label lag, leakage fields, join rules
and base rate.

## Run on Kaggle

```python
!git clone https://github.com/letheshsudhakar-wq/Vajra-sense.git
!pip install -q duckdb pyarrow lightgbm scikit-learn
%cd Vajra-sense/ml/train
!python train_mule.py --mode lite                       # D5 + S5: first run, minutes
!python train_mule.py --mode full --ablation --memory 24GB   # D1 + D3 + D4 + S5
```

Outputs go to `/kaggle/working/mule_model/`:

| File | What it is |
|---|---|
| `report.md` | **Read first.** AP vs base rate, ROC-AUC, precision/recall, cut-offs, ablation, per-bank AP, top features |
| `metrics.json` | The same numbers, for code and slides |
| `model_mule.joblib` | Bundle for the backend: LightGBM model, feature list, categories, calibrator, cut-offs |
| `scores_eval.parquet` | Score, tier and top 3 reasons for every account in each evaluation quarter |
| `submission_mule_accounts*.csv` | `account_id,score` for the leaderboard scope; see "Which submission to upload" |
| `feature_importance.csv` | Gain and splits per feature |
| `cache/` | Feature tables per window. Reruns reuse them; pass `--rebuild` after changing features |

## How it works

**Windows.** One row per account per quarter, for accounts with at least one successful
transaction in that quarter. This mirrors the leaderboard scope.

| Role | Default | Why |
|---|---|---|
| Train | Oct–Dec 2024, Jan–Mar 2025, Apr–Jun 2025 | Labels have had time to arrive |
| Validate | Jul–Sep 2025 | The latest labelled quarter, closest to the leaderboard |
| Score | Oct–Dec 2025 (public), Jan–Mar 2026 (private) | The submission takes each account's max over the two |

**Label.** An account is positive if it is flagged during the quarter or within `--label-lag-days`
(default 30) after it. The lite explore report shows activity peaking in the week before the flag and
halving two weeks after it, so flags follow the burst closely. 90 days would count accounts whose
burst falls in the next quarter.

**Accounts flagged before a quarter** are known mules at that point. In the lite data 99.6% keep
transacting after their flag, and no account is flagged twice. They're left out of training.
`--prior-flag-policy top` (default) makes them HIGH in `scores_eval.parquet`, which is what the app
should do.

**Which submission to upload.** It isn't stated whether the leaderboard counts known mules as
positives, so the run writes three files:

| File | Known mules are ranked | Right if the leaderboard label is |
|---|---|---|
| `submission_mule_accounts_prior_top.csv` | first | "is a mule" |
| `submission_mule_accounts_prior_bottom.csv` | last | "newly flagged in the quarter" |
| `submission_mule_accounts_prior_model.csv` | by model score | (fallback) |

**Upload `prior_bottom`.** The public board settles it. For every team on 5 Dec, precision in the
top 1% × 1% ÷ recall in the top 1% = **0.27% of accounts are positive**, which is about one quarter's
new flags. Known mules are about 0.6% of accounts, so if they counted the rate would be above 0.6%.
They are negatives (no account is flagged twice), and `prior_top` would put about 1,000 guaranteed
false positives at the very top. The app still treats a known mule as HIGH risk to pay; that is
`--prior-flag-policy top`, and it only affects `scores_eval.parquet`.

**Banks pick their own threshold.** `report.md` has a table for each bank: for each share of genuine
accounts the bank accepts freezing by mistake, it gives the threshold on the calibrated score, the
share of mules caught, precision, and accounts frozen per 10,000. The same table is in
`metrics.json` and in the model bundle (`bank_operating_points`) for the app.

**Feature groups** (column prefix → group; used for the ablation table):

| Prefix | Group | Examples |
|---|---|---|
| `w_` | Window flow | same-day and 2-day pass-through, payers per account, cash-out share, low-balance share, night share |
| `h_`, `r_` | History and change | 180-day history, inflow vs own history, dormancy before the window, share of new payers |
| `s_` | Account | product, channel, age; mule rate of the same `sourced_by` and branch (past flags only) |
| `c_` | Customer and identity | KYC fields; records sharing PAN/Aadhaar/mobile/address; same person with a flagged account |
| `p_` | Prior labels | alerts, liens, complaints, negative registry dated **before** the window |
| `g_` | Graph | payers and payees shared with known mules, weighted by 1/degree so big merchants don't dominate |
| `l_` | Mule layers | money flowing out of known mules and of UPI IDs victims reported, followed layer by layer across banks until the chain ends (network → payee_registry → S5 vpa_directory, plus S5 payments_extract). Merchants and payees with 25+ payers are hubs: kept, never expanded through. Inflow features are NULL when the account's UPI ID is unknown |
| `d_` | Device and session (D3) | customers per device, recent bindings, mobile changes, call/screen-share share in sessions |

**Leakage guards.**
- Snapshot `status`, `status_code_raw`, `lien_amount` and `close_date` are never used.
- Label-like tables count only before the window start.
- The feature builder stops if any join duplicates an account.
- A feature group that fails is skipped and listed in the report, instead of being filled with
  invented values.

**Cut-offs** are set on calibrated validation scores:
- **HIGH:** the lowest score where precision is at least `--high-precision` (default 50%).
- **MEDIUM:** warns at most `--friction-budget` (default 0.5%) of unflagged accounts.

The report shows the precision, recall and share of genuine accounts warned at each cut-off. These
are the numbers for the slide.

## Read the report critically

- **Compare AP with the base rate.** Random ranking scores AP = base rate. Say "AP 0.31 vs base rate
  0.6%", not just "AP 0.31".
- **Suspect a feature that takes most of the gain, or near-perfect AP.** Check that feature's dates
  first.
- **Unflagged accounts at the top of the ranking may be real unflagged mules.** Look at a few before
  calling them false positives.
- **A big AP gap between banks** usually means a recording difference (timestamp precision, missing
  columns), not behaviour.
- **Calibration** is fitted on the train-only model, then applied to the refit model. Use
  `--no-refit` if the tiers look shifted.

## Smoke test (no real data)

```bash
python ml/explore/tests/make_fixture.py /tmp/fx
python ml/train/train_mule.py --mode lite --input-root /tmp/fx --out /tmp/fx/model --memory 2GB --ablation
```

The fixture plants an obvious mule pattern, so its near-perfect AP means nothing. It only checks
that the pipeline runs from start to finish.

## Use it in the app

The app checks a payee by UPI ID, and the model scores accounts. S5 `vpa_directory` links the two.

1. **Export payee scores** (on Kaggle, or locally with `vpa_directory.parquet` downloaded from S5):
   ```bash
   python ml/train/export_app_scores.py --scores mule_model/scores_eval.parquet        --model mule_model/model_mule.joblib --vpa vpa_directory.parquet        --negative negative_registry.parquet --out app_scores
   ```
   This writes `app_scores.csv.gz`, `app_meta.json` and `demo_payees.csv` (UPI IDs to try in the demo).
   Only behavioural reasons are kept; age, state, occupation, income and branch never reach a user.
2. **Load into Redis** with the deployed backend's `OPRF_SECRET_KEY` and `REDIS_URL`:
   ```bash
   cd backend && python load_mule_scores.py ../app_scores --env-file path/to/.env
   ```
   Each UPI ID becomes its PPRT first, so Redis stores tokens only. About 1.5 ms per UPI ID.
3. `/v1/risk/score` looks up the payee's PPRT in `vajra-model:mule`. If it's there, the calibrated
   score replaces the legacy model. The model's cut-offs map to the app's tier lines (MEDIUM 0.40,
   HIGH 0.75), known mules score 0.95, and the reasons come from the model.
   `graph_metrics.mule_model` shows the probability, tier and quarter. `/health` reports `mule_scores`.
   `/v1/demo/reset` doesn't touch these keys.

Don't commit `app_scores/` or `mule_model/`; they're derived from the RBIH data.
