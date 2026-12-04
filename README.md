# VajraSense — Privacy-Preserving Pre-PIN UPI Mule Detection

VajraSense is a full-stack fintech fraud intelligence platform that detects **cross-bank mule accounts and rapid layering chains** *before* a customer enters their UPI PIN — without exposing raw VPAs, phone numbers, PINs, or blinding scalars across bank boundaries.

---

## Key Capabilities

1. **Privacy-Preserving OPRF Identity Tokenization (RFC 9497 `ristretto255-SHA512`)**
   - Client-side blinding (`blindVpa`) converts a UPI VPA into a blinded curve point before leaving the device.
   - The backend evaluates the blinded point (`POST /v1/oprf/evaluate`) without learning the raw VPA.
   - The client unblinds (`finalizeOprf`) to derive a deterministic **Privacy-Preserving Risk Token (PPRT)**.
   - Raw VPAs, PINs, and secret blinding scalars are **never** transmitted to the backend or Command Centre.

2. **Dedicated Pre-PIN Recipient Risk Assessment (`/app`)**
   - Google Pay-inspired mobile UPI simulator with Home, Money, You, QR Scanner, Bank Selection, and Transaction History.
   - Mandatory **`RISK_REVIEW`** state (`components/mobile/RecipientRiskScreen.tsx`) between bank selection and PIN entry:
     - Displays `LOW RISK` (`#ECFDF3`), `MEDIUM RISK` (`#FFFAEB`), or `HIGH RISK` (`#FEF2F2`) with a `0–100` score and customer-friendly explanations (`lib/explainability.ts`).
     - Enforces backend-driven cooling-off timers (`cooling_off_seconds`) before `PIN_ENTRY` is unlocked.
     - Blocks PIN entry if risk assessment is unavailable (`RISK_UNAVAILABLE`).

3. **Real-Time Fraud Intelligence Command Centre (`/dashboard`)**
   - Monochrome black-and-white enterprise console (`#09090B` / `#18181B` / `#27272A`).
   - **Live Transaction & Mule Network** (`components/dashboard/MuleNetwork.tsx`): Interactive graph driven by live Server-Sent Events (`GET /v1/stream/events`), keyed by PPRT with pending vs. settled edges, risk-tier node colors (`#22C55E`, `#F59E0B`, `#EF4444`), and a Selected Node Intelligence panel.
   - **AI Explainability & Latency Telemetry**: Reason-code mapping and P50/P95 latency metrics.
   - **Privacy Audit & Cryptographic Intelligence**: Live SSE audit stream and OPRF protocol telemetry.
   - **Demo Controls**: Simulation mode controls for multi-hop mule chains and demo resets.

---

## Architecture

```
┌──────────────────────────────┐        RFC 9497 OPRF         ┌──────────────────────────────────┐
│  Customer UPI App (/app)     │ ───────────────────────────▶ │  FastAPI Backend (Render)        │
│  - Next.js 16 + React 19     │   POST /v1/oprf/evaluate     │  - /health                       │
│  - Client-side ristretto255  │   POST /v1/risk/score        │  - /v1/oprf/evaluate             │
│  - RecipientRiskScreen       │   POST /v1/tx/ingest         │  - /v1/risk/score (LightGBM)     │
└──────────────────────────────┘                              │  - /v1/tx/ingest (Taint Graph)   │
                                                              │  - /v1/stream/events (SSE)       │
┌──────────────────────────────┐        EventSource SSE       │  - Redis Graph & Pub/Sub         │
│  Command Centre (/dashboard) │ ◀─────────────────────────── │  - /v1/demo/reset                │
└──────────────────────────────┘   risk_scored / tx_ingested  └──────────────────────────────────┘
```

### Payment State Machine (`lib/payment-machine.ts`)

```
HOME → RECIPIENT_SELECTED → AMOUNT_ENTERED → BANK_SELECTED → RISK_CHECKING
  → RISK_REVIEW → [COOLING_OFF (when required)] → PIN_ENTRY → PROCESSING → SUCCESS
```

---

## Environment Configuration

Create `.env.local` in the project root:

```env
NEXT_PUBLIC_API_URL=https://vajra-sense.onrender.com
NEXT_PUBLIC_API_MODE=live
```

- **Live Backend**: `https://vajra-sense.onrender.com` (OpenAPI docs at `https://vajra-sense.onrender.com/docs`)
- **Local Fallback**: `http://localhost:8000`
- **Mock Mode**: Set `NEXT_PUBLIC_API_MODE=mock` for offline simulation without a backend.

---

## Getting Started

### Frontend

```bash
npm install
npm run dev
```

Open:
- `http://localhost:3000` — Landing Page (`/`)
- `http://localhost:3000/app` — Customer UPI App Simulator (`/app`)
- `http://localhost:3000/dashboard` — Fraud Intelligence Command Centre (`/dashboard`)

### Backend (Local)

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

---

## Verification & Test Scripts

```bash
npm run test:oprf     # RFC 9497 ristretto255-SHA512 client/server parity & point validation
npm run test:phase2   # Privacy invariants, schema validators, and payment state machine
npm run test:phase3   # Explainability mapping, formatting, and latency telemetry
npm run typecheck     # TypeScript type checking (tsc --noEmit)
npm run lint          # ESLint
npm run build         # Production Next.js build
```

---

## Project Structure

- `app/page.tsx` — Dual-view landing page (`/`)
- `app/app/page.tsx` — Customer UPI mobile simulator (`/app`)
- `app/dashboard/page.tsx` — Fraud Intelligence Command Centre (`/dashboard`)
- `components/mobile/` — Mobile screens (`AmountScreen`, `RecipientRiskScreen`, `PinScreen`, `SuccessScreen`, etc.)
- `components/dashboard/` — Command Centre panels (`MuleNetwork`, `PrivacyAudit`, `TransactionsTable`, `DemoControls`, etc.)
- `hooks/` — `usePayment.tsx`, `useRiskScore.ts`, `useEventStream.ts`, `useBackendHealth.ts`
- `lib/` — `oprf-core.ts`, `oprf.ts`, `api.ts`, `api-validators.ts`, `sse.ts`, `payment-machine.ts`, `explainability.ts`, `metrics.ts`
- `backend/` — FastAPI server (`main.py`), LightGBM model (`model_lgbm.joblib`), demo seeding (`seed_demo.py`, `replay_demo.py`)

---

## Disclaimer

VajraSense is a fraud-intelligence simulation prototype. It does not collect real banking credentials or initiate real financial transactions.
