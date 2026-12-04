# VajraSense Web (`vajrasense-web`)

Privacy-Preserving Real-Time UPI Mule & Fraud Detection System — **Frontend, Client-Side OPRF Cryptography & Live Visualization**.

> **Simulation Notice**: `/app` is a payment simulation prototype using fictional demo accounts, fictional balances, and a fixed simulation PIN (`1234`). It never collects real banking credentials or initiates real financial transactions.

## Architecture & Responsibility Split

- **Frontend (Member 2 — This Repo)**:
  - **View A (`/app`)**: Google Pay-inspired mobile UPI simulator (`PhoneShell`, 20 screens, pre-PIN payment state machine, 10s cooling-off intervention, collapsible Cryptographic Privacy Inspector).
  - **View B (`/dashboard`)**: Dark-mode Fraud Intelligence Command Centre (KPIs, `react-force-graph-2d` `U → A → B → C` network explorer, Node Intelligence Panel, zero-PII DPDP audit terminal, reason-code explainability, latency telemetry, demo controls, Judge Access QR).
  - **Client Cryptography (`lib/oprf-core.ts`, `lib/oprf.ts`)**: RFC 9497 `ristretto255-SHA512` (mode `0x00`) blinding, point validation, unblinding, and finalization via `@noble/curves/ed25519.js`.
- **Backend (Member 1 — Separate FastAPI Repo)**:
  - `POST /v1/oprf/evaluate`, `POST /v1/risk/score` (Redis + LightGBM), `POST /v1/tx/ingest`, `GET /v1/stream/events` (SSE), and `POST /v1/demo/reset` (Phase 4).

## Technology Stack

- Next.js 16.5 (App Router, Turbopack), React 19, TypeScript 5.9, Tailwind CSS v4
- `@noble/curves` (`ristretto255_oprf`), `framer-motion`, `lucide-react`, `recharts`, `react-force-graph-2d`, `qrcode`

## Local Development

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Hosted FastAPI base URL (HTTPS required in production) |
| `NEXT_PUBLIC_API_MODE` | `mock` | `mock` (local fixtures) or `live` (requires hosted FastAPI) |

## Available Routes

- `/` — Entry hub linking View A and View B
- `/app` — Customer UPI App Simulator (desktop phone bezel + full-screen mobile)
- `/dashboard` — Fraud Intelligence Command Centre

## Demo Personas (`/app`)

Blind Judge Mode is enabled by default on `/app` to hide risk labels:
1. **Aarav Fresh Mart** (`aarav.mart@okicici`) — Verified Merchant (low-risk baseline)
2. **Rohan Traders** (`rohan.traders@okaxis`) — High-Velocity Mule B
3. **Kiran Logistics** (`kiran.nodec@okhdfcbank`) — 3-Hop Layering Node C

## Testing & Verification

```bash
npm run test:oprf     # RFC 9497 ristretto255-SHA512 parity & point validation
npm run test:phase2   # Privacy, API schema validation, state machine enforcement
npm run test:phase3   # Explainability, formatting, latency telemetry
npm run typecheck     # tsc --noEmit
npm run lint          # ESLint (0 errors, 0 warnings)
npm run build         # Production Next.js build
```

## Vercel Deployment Instructions

1. Import the repository into Vercel (Framework Preset: **Next.js**).
2. Set `NEXT_PUBLIC_API_MODE` (`mock` for standalone preview, or `live` once FastAPI is hosted).
3. Set `NEXT_PUBLIC_API_URL` to your HTTPS FastAPI URL (with CORS enabled for your Vercel domain).
4. Deploy. The Judge Access QR in `/dashboard` automatically uses `window.location.origin + "/app"`.

## Known Limitations

- Client-side cooling-off countdown is a prototype UX control; production banking requires server-side enforcement.
- PPRTs are pseudonymous cryptographic tokens, not automatically anonymous personal data under DPDP Act 2023.
- Live backend interoperability, SSE streaming, and protected `POST /v1/demo/reset` remain pending Member 1's hosted FastAPI deployment.
