# VajraSense

**Privacy-Preserving Real-Time UPI Mule & Authorised Push Payment (APP) Fraud Detection System**

Built by **Vraj Ardeshana**

VajraSense combines client-side **RFC 9497 `ristretto255-SHA512` Oblivious Pseudorandom Functions (OPRF)**, **Upstash Redis multi-hop graph taint propagation (`0.75x` decay)**, a **calibrated LightGBM behavioral classifier**, and an **Innocent-User Trust Shield** to deliver pre-PIN fraud interventions without exposing raw UPI VPAs or PII to the central risk engine.

---

## System Architecture

```text
+-----------------------------------+        Blinded Element (32B hex)        +-----------------------------------+
|  Next.js 16.5 Frontend            | ----------------------------------------> |  FastAPI Backend (backend/)       |
|  - /app: Mobile UPI Simulator     |                                           |  - POST /v1/oprf/evaluate         |
|  - /dashboard: Command Centre     | <---------------------------------------- |  - POST /v1/risk/score            |
|  - @noble/curves OPRF Blinding    |        Evaluated Element + eval_ms        |  - POST /v1/tx/ingest             |
+-----------------------------------+                                           |  - GET  /v1/stream/events (SSE)   |
                 |                                                              |  - POST /v1/demo/reset            |
                 |  PPRT + Amount + TS (No Raw VPA)                             +-----------------+-----------------+
                 +----------------------------------------------------------------------------->  |
                                                                                                  v
                                                                                +-----------------------------------+
                                                                                |  Upstash Redis + LightGBM         |
                                                                                |  - vajra:node:{pprt} state        |
                                                                                |  - 0.75x BFS taint propagation    |
                                                                                |  - CalibratedClassifierCV (.joblib)|
                                                                                +-----------------------------------+
```

### Core Components
- **Frontend (`app/`, `components/`, `lib/`, `hooks/`)**:
  - **View A (`/app`)**: UPI payment flow simulator with pre-PIN risk checks, graduated cooling-off buffers (`8s` / `60s`) with dynamic safe-amount caps, and a live Cryptographic Privacy Inspector.
  - **View B (`/dashboard`)**: Fraud Intelligence Command Centre with live SSE telemetry (`/v1/stream/events`), graph snapshot hydration (`/v1/graph`), and demo reset controls.
- **Backend (`backend/`)**:
  - Async FastAPI service (`backend/main.py`) backed by Upstash Redis (`rediss://`), PyNaCl scalar arithmetic, and `backend/model_lgbm.joblib`.

---

## RFC 9497 `ristretto255-SHA512` OPRF Privacy Layer

1. **Normalize & Blind (Client)**: The user's device normalizes the payee VPA (`trim().toLowerCase()`), hashes to the `ristretto255` group (`HashToGroup-OPRFV1-\x00-ristretto255-SHA512`), and multiplies by an ephemeral random scalar `r` (`B = [r]P`).
2. **Blind Evaluate (Server)**: `POST /v1/oprf/evaluate` decodes the canonical 32-byte `ristretto255` point and evaluates `Z = [k]B` using `OPRF_SECRET_KEY` (reduced modulo `L` via `nacl.bindings.crypto_core_ed25519_scalar_reduce`). The server never sees the plaintext VPA.
3. **Unblind & Finalize (Client)**: The client computes `N = [r^-1]Z = [k]P` and derives the deterministic 128-char hex **Privacy-Preserving Risk Token (PPRT)** via `SHA-512(I2OSP(len(vpa),2) || vpa || I2OSP(len(N),2) || N || "Finalize")`.
4. **Zero-PII Risk Lookup**: Subsequent `/v1/risk/score` and `/v1/tx/ingest` calls transmit only PPRTs (`src_pprt`, `dst_pprt`).

---

## DPDP Act 2023 Alignment

- **Data Minimization**: Raw VPAs, phone numbers, and account numbers never leave the client device during OPRF-blinded risk checks and are not stored in `vajra:node:{pprt}` Redis hashes or emitted on `/v1/stream/events`.
- **Purpose Limitation**: PPRTs are scoped strictly to cross-bank mule graph scoring and transaction taint propagation (`vajra:node:{pprt}`, `vajra:graph:out:{pprt}`, `vajra:graph:in:{pprt}`).
- **Pre-Transaction Transparency & Friction**: Graduated pre-PIN cooling-off buffers (`8s` for `MEDIUM`, `60s` for `HIGH`) with dynamic safe-amount caps (`safe_amount_cap`: ₹2,000 for `MEDIUM`, ₹1,000 or ₹500 for `HIGH`) paired with structured `reason_codes` rather than opaque silent blocks.
- **Tamper-Evident Branch Revocation**: `POST /v1/branch/revoke` (aligned with RBIH DPIP) records a SHA-256 hash-chained audit entry (`prev_hash`, `entry_hash`, `emp_id`, `emp_name`, `branch_ifsc`, `timestamp_utc`) in `vajra:audit:revocations`, verifiable via `GET /v1/branch/audit`.
- *Note*: Cryptographic PPRTs are pseudonymous risk tokens; production deployments should enforce key rotation, access controls, and retention TTLs per Digital Personal Data Protection Act, 2023 compliance policies.

---

## Calibrated LightGBM + Trust Shield Metrics (RBIH FIH26)

`backend/model_lgbm.joblib` bundles a calibrated `CalibratedClassifierCV` wrapping `LGBMClassifier` (`scikit-learn==1.6.1`) evaluated on **RBIH FIH26** behavioral & graph features:

| Metric / Parameter | Value |
| :--- | :--- |
| **ROC-AUC** | `0.7504` (`0.75036`) |
| **False Positive Rate (FPR)** | `0.0995%` (`0.000995`) |
| **PR-AUC** | `0.0223` (`0.02226`) |
| **Calibration High Threshold** | `0.050` |
| **Graph Taint Hop Decay** | `0.75x` per hop (BFS up to 6 hops) |

### Risk Blending, Sleeper-Mule Signals & Innocent-User Trust Shield
- **11 Model Features**: `taint_score`, `passthrough_ratio`, `tx_velocity_per_hour`, `round_amount_ratio`, `night_tx_ratio`, `counterparty_diversity`, `tenure_days`, `is_merchant_acct`, `trust_shield_score`, `total_tx_count`, `avg_tx_amount`.
- **Normalized ML Score**: `ml_risk = min(1.0, raw_prob / max(high_threshold, 0.05) * 0.75)`. When `ml_risk > 0` (and `trust_shield < 0.8`), `LGBM_BEHAVIOURAL_RISK_SCORE` is appended to `reason_codes` and blended via `max(ml_risk, taint_score, heuristic_score)`.
- **Sleeper-Mule Z-Score & MuleHunter.ai Signals**: Self-normalized spike ratio `amount / max(baseline_avg_amount, 500.0)` detects aged accounts (`tenure_days >= 365`) bursting `>10x` (`SLEEPER_MULE_REGIME_SPIKE`), shared devices (`device_account_count >= 3` → `SHARED_DEVICE_RENTED_MULE`), and intra-bank alerts (`mulehunter_flag` → `MULEHUNTER_INTRA_BANK_ALERT`).
- **Graduated Cooling-Off Buffers & Safe Caps**:
  - `LOW` (`< 0.40`): `cooling_off_seconds = 0`, `safe_amount_cap = null`, `intervention_mode = "ALLOW"`.
  - `MEDIUM` (`0.40 <= score < 0.75`): `cooling_off_seconds = 8`, `safe_amount_cap = 2000.0` (if `amount > 2000`), `intervention_mode = "COOLING_OFF_5S"`.
  - `HIGH` (`>= 0.75`): `cooling_off_seconds = 60`, `safe_amount_cap = 1000.0` (or `500.0` if `taint_score >= 0.85`, when `amount > 1000`), `intervention_mode = "COOLING_OFF_60S_CAP"`.
- **Innocent-User Trust Shield**: Accounts with `trust_shield >= 0.8` (such as high-volume legitimate grocery merchants) suppress false-positive taint/velocity elevation to `risk_tier: "LOW"` and emit `TRUST_SHIELD_VERIFIED_HISTORY`.

---

## API Quickstart

### 1. Run Backend Locally

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# Ensure backend/.env contains REDIS_URL and OPRF_SECRET_KEY
python seed_demo.py
uvicorn main:app --host 0.0.0.0 --port 8000
```

### 2. Run Frontend Locally

```bash
npm install
cp .env.example .env.local
# Set NEXT_PUBLIC_API_MODE=live and NEXT_PUBLIC_API_URL=http://localhost:8000
npm run dev
```

### 3. Endpoints & Curl Examples

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Service & Upstash Redis health check (`{"status":"ok","redis":true}`) |
| `/v1/oprf/evaluate` | `POST` | Blind `ristretto255` OPRF evaluation (`blinded_element`, returns `evaluated_element` + `eval_ms`) |
| `/v1/risk/score` | `POST` | Pre-PIN PPRT risk scoring (LightGBM + graph taint + Z-score + Trust Shield + payer `context` + `notify_trusted_contact`) |
| `/v1/tx/ingest` | `POST` | Transaction ingestion with `0.75x` hop taint propagation + MuleHunter/device signals |
| `/v1/tokens/publish` | `POST` | Bank token ingestion (`risk_band`, bucket flags, taint floor + `TOKEN_PUBLISHED` SSE) |
| `/v1/report` | `POST` | Victim report ring-graph feedback loop (`taint=1.0`, `0.75x` neighbor propagation + `SCAM_REPORTED` SSE) |
| `/v1/onboarding/screen` | `POST` | DPIP smart registry account-opening screen (`BLOCK_ACCOUNT_OPENING` / `ALLOW_WITH_PROBATION` / `ALLOW` + `ONBOARDING_SCREENED` SSE) |
| `/v1/graph` | `GET` | Snapshot of all `vajra:node:*` hashes and recent edges for `/dashboard` hydration |
| `/v1/stream/events` | `GET` | Real-time SSE stream (`data: <json>` compatible with `EventSource.onmessage`) |
| `/v1/branch/revoke` | `POST` | DPIP branch revocation (`taint=0`, `trust_shield=0.95`, SHA-256 hash-chained audit + SSE) |
| `/v1/branch/audit` | `GET` | Returns and verifies integrity of the SHA-256 hash-chained revocation log |
| `/v1/demo/reset` | `POST` | Clears `vajra:*` Redis state and re-seeds the 5 demo personas |

```bash
# 1. Health check & reset 5 demo personas
curl -s http://localhost:8000/health
curl -s -X POST http://localhost:8000/v1/demo/reset

# 2. Publish bank risk token
curl -s -X POST http://localhost:8000/v1/tokens/publish \
  -H "Content-Type: application/json" \
  -d '{"payee":"suspect.icici@upi","bank_id":"ICICI","risk_band":"high","account_age_bucket":"<30d","inflow_bucket":"high","distinct_payers_bucket":"high","dormancy_flag":true,"fanout_flag":true}'

# 3. Score risk with optional payer call/QR context (triggers notify_trusted_contact)
curl -s -X POST http://localhost:8000/v1/risk/score \
  -H "Content-Type: application/json" \
  -d '{"payee":"sleeper.mule@upi","amount":7500,"context":{"first_time_payee":true,"source":"qr","active_call":true,"name_matches_listing":false}}'

# 4. Submit victim scam report (sets taint=1.0 & propagates 0.75x to neighbors)
curl -s -X POST http://localhost:8000/v1/report \
  -H "Content-Type: application/json" \
  -d '{"payee":"mule.alpha@upi","reporter_bank":"SBI","scam_type":"APP_QR_DEPOSIT","notes":"Victim reported fake QR deposit"}'

# 5. DPIP account-opening screen (probation or block)
curl -s -X POST http://localhost:8000/v1/onboarding/screen \
  -H "Content-Type: application/json" \
  -d '{"applicant_id":"app-101","mobile_hash":"mob_hash_1","device_id":"dev_shared_1","target_vpa":"new.mule@upi","bank_id":"HDFC","accounts_opened_30d":3}'

# 6. Branch revocation + audit log check
curl -s -X POST http://localhost:8000/v1/branch/revoke \
  -H "Content-Type: application/json" \
  -d '{"payee":"sleeper.mule@upi","emp_id":"BM-4091","emp_name":"Anita Deshmukh","branch_ifsc":"SBIN0004091","evidence_note":"KYC verified"}'
curl -s http://localhost:8000/v1/branch/audit
```

### Seeded Demo Personas

| Persona | Identifier | `taint_score` | `trust_shield` | Key Signals | Expected `risk_tier` |
| :--- | :--- | :---: | :---: | :--- | :--- |
| Clean Merchant | `merchant@upi` | `0.00` | `1.0` | `hops=99`, `tenure=365d` | `LOW` (`TRUST_SHIELD_VERIFIED_HISTORY`) |
| Compromised Mule B | `mule.b@upi` | `0.92` | `0.0` | `hops=1`, high passthrough | `HIGH` (`60s` buffer, `COOLING_OFF_60S_CAP`) |
| 3-Hop Layering Node C | `layer.c@upi` | `0.52` | `0.0` | `hops=3`, `inflow=20k` | `MEDIUM` (`8s` buffer, `COOLING_OFF_5S`) |
| Innocent Grocery Store | `kirana.store@upi` | `0.25` | `1.0` | `hops=4`, `inflow=85k` | `LOW` (`TRUST_SHIELD_VERIFIED_HISTORY`) |
| Sleeper Mule D | `sleeper.mule@upi` | `0.78` | `0.0` | `tenure=540d`, `baseline=350`, `devices=4` | `HIGH` (`60s` buffer, `SLEEPER_MULE_REGIME_SPIKE`, `SHARED_DEVICE_RENTED_MULE`) |
