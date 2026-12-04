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
  - **View A (`/app`)**: UPI payment flow simulator with pre-PIN risk checks, 10-second cooling-off intervention on `HIGH` risk payees, and a live Cryptographic Privacy Inspector.
  - **View B (`/dashboard`)**: Fraud Intelligence Command Centre with live SSE telemetry (`/v1/stream/events`), transaction network visualization, and demo reset controls.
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
- **Pre-Transaction Transparency & Friction**: High-risk payees trigger a 10-second pre-PIN cooling-off period (`cooling_off_seconds: 10`) paired with structured `reason_codes` rather than opaque silent blocks.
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

### Risk Blending & Innocent-User Trust Shield
- **11 Model Features**: `taint_score`, `passthrough_ratio`, `tx_velocity_per_hour`, `round_amount_ratio`, `night_tx_ratio`, `counterparty_diversity`, `tenure_days`, `is_merchant_acct`, `trust_shield_score`, `total_tx_count`, `avg_tx_amount`.
- **Normalized ML Score**: `ml_risk = min(1.0, raw_prob / max(high_threshold, 0.05) * 0.75)`. When `ml_risk > 0` (and `trust_shield < 0.8`), `LGBM_BEHAVIOURAL_RISK_SCORE` is appended to `reason_codes` and blended via `max(ml_risk, taint_score, heuristic_score)`.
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
| `/v1/risk/score` | `POST` | Pre-PIN PPRT risk scoring (LightGBM + Redis graph taint + Trust Shield) |
| `/v1/tx/ingest` | `POST` | Transaction ingestion with `0.75x` hop BFS taint propagation |
| `/v1/stream/events` | `GET` | Real-time SSE stream (`data: <json>` compatible with `EventSource.onmessage`) |
| `/v1/demo/reset` | `POST` | Clears `vajra:*` Redis state and re-seeds the 4 demo personas |

```bash
# 1. Health check
curl -s http://localhost:8000/health

# 2. Reset & seed demo personas
curl -s -X POST http://localhost:8000/v1/demo/reset

# 3. Evaluate OPRF
curl -s -X POST http://localhost:8000/v1/oprf/evaluate \
  -H "Content-Type: application/json" \
  -d '{"input":"mule.b@upi"}'

# 4. Score risk
curl -s -X POST http://localhost:8000/v1/risk/score \
  -H "Content-Type: application/json" \
  -d '{"payee":"mule.b@upi","amount":1500}'

# 5. Ingest transaction with 0.75x taint propagation
curl -s -X POST http://localhost:8000/v1/tx/ingest \
  -H "Content-Type: application/json" \
  -d '{"sender":"victim@upi","receiver":"mule1@upi","amount":25000,"is_fraud":true}'
```

### Seeded Demo Personas

| Persona | Identifier | `taint_score` | `trust_shield` | `hops_to_flagged` | Expected `risk_tier` |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Clean Merchant | `merchant@upi` | `0.00` | `1.0` | `99` | `LOW` (`TRUST_SHIELD_VERIFIED_HISTORY`) |
| Compromised Mule B | `mule.b@upi` | `0.92` | `0.0` | `1` | `HIGH` (`cooling_off_seconds: 10`) |
| 3-Hop Layering Node C | `layer.c@upi` | `0.52` | `0.0` | `3` | `MEDIUM` |
| Innocent High-Volume Grocery Store | `kirana.store@upi` | `0.25` | `1.0` | `4` | `LOW` (`TRUST_SHIELD_VERIFIED_HISTORY`) |
