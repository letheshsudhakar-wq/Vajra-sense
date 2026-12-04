# Stage 1: exploring the FIH26 data before any modelling

These scripts follow the organisers' advice: **explore, understand and validate the data before
building features or models.** They only read the datasets and write small reports. They don't
train anything and never copy raw data into the repo.

| Script | Question it answers | Cost |
|---|---|---|
| `s01_inventory.py` | Which tables exist, how many rows (exact), their columns, and whether bank files disagree on schema | Seconds: reads only Parquet footers |
| `s02_profile.py` | Null %, cardinality, min/max and top values for every column, plus missingness that differs **by bank** | Minutes; big tables are profiled on random whole files |
| `s03_keys_joins.py` | Are keys unique, which joins multiply rows, does every reference resolve, how one person links across banks, and can a payment's counterparty be linked to a payee | Minutes (lite), longer (full) |
| `s04_labels_time.py` | Time coverage, base rates, label lag, how label sources overlap, **leakage in snapshot fields**, activity around the flag date, and a first signal probe with counterexamples | Minutes (lite), longer (full) |

Each script writes `NN_name.md` (for you to read) and `NN_name.json` (for later code) to `--out`.

## Run on Kaggle

1. Create a notebook (CPU, Internet on). Add these datasets as inputs: **D5 lite sample** and
   **S5 scam artefacts** to start. Add **D1, D3 and D4** later for full mode.
2. Get the code into the notebook:

   ```python
   !git clone https://github.com/letheshsudhakar-wq/Vajra-sense.git
   !pip install -q duckdb pyarrow
   %cd Vajra-sense/ml/explore
   ```

3. Lite run first (D5 + S5):

   ```python
   !python run_all.py --mode lite
   ```

4. Read `/kaggle/working/explore_reports/*.md`. In `01_inventory.md`, compare the row counts
   with the README tables on Kaggle. A mismatch means a table was grouped wrongly or a download
   is incomplete. Fix that before trusting anything else.
5. Full run (D1 + D3 + D4 + S5) once lite looks right:

   ```python
   !python run_all.py --mode full --memory 24GB
   ```

   Run single scripts with `--only s03 s04`, or profile chosen tables with
   `python s02_profile.py --mode full --tables "transactions|network"`.

The scripts find the datasets under `/kaggle/input` by their slug (for example `fih26-d1-core-banking`),
at any depth. If they're mounted somewhere else, pass the path for each one, for example
`--root d1=/kaggle/input/some-folder`. `--sample-rows` (default 20M) controls how much of the
big tables the profile and duplicate checks read. Row counts in `01_inventory` are always exact.

## Run locally (smoke test only)

```bash
python ml/explore/tests/make_fixture.py /tmp/fx
python ml/explore/run_all.py --mode lite --input-root /tmp/fx --out /tmp/fx/reports --memory 2GB
```

The fixture copies only the folder layout and column names. Its values are random, so **its
reports mean nothing.** It exists so the scripts can be checked end to end without the real data.

## What to write down after reading the reports

These are the questions the reports are built to answer. Write the answers in `docs/` before
stage 2. Each answer decides a modelling choice.

1. **Base rate:** what % of accounts are flagged, per bank? Average precision of a random ranking
   equals this. Report every model as "AP X vs base rate Y".
2. **Label lag:** how many days after the activity are accounts flagged, and fraud payments
   reported? This decides the feature window and how to treat the last weeks before 2025-09-30.
3. **Leakage:** do snapshot `status`, `lien_amount` or `close_date` almost equal the label? If so,
   they record the bank's reaction to a flag and must not be features.
4. **Joins:** which joins multiply rows (customer ↔ account roles, txn_id duplicates)? Pick one
   rule per join and keep it.
5. **Bank differences:** timestamp precision, columns only some banks fill, status codes. Which
   features stay comparable across all five banks?
6. **Payee linking:** can a payment's counterparty be tied to a payee_ref or account_id
   (`cp_identifier` is masked)? If not, the cross-bank graph must come from D3 `network` and S5.
7. **Evaluation scope:** how many scored accounts were opened after the snapshot, so have no
   history? They need a cold-start path, which is the "unseen payee" case in the app.
8. **First signals and counterexamples:** which simple flow signals separate flagged accounts,
   and which unflagged account types look the same (merchants, aggregators, business accounts)?

## Next stages (not in these scripts)

- Stage 3: hypotheses, each tested against counterexamples.
- Stage 4: a validation plan that mirrors the leaderboard (out-of-time windows).
- Stage 5: features with a clear reason to exist.
- Stage 6: a LightGBM baseline scored by average precision, then improvements compared by ablation.
- Stage 7: review for bugs, leakage and reproducibility.
