# CareSync Server

CareSync Server is the Express/MongoDB API for the CareSync telehealth platform.

## Features

- Better Auth email/password and Google OAuth integration
- JWT/session authentication and role authorization
- MongoDB doctor, department, slot, appointment, payment, review, prescription, and contact modules
- Compound doctor search with server-side pagination
- Atomic appointment booking and overlap prevention
- MongoDB analytics and aggregation pipelines
- SSLCommerz sandbox/live initialization and server-side payment validation
- Gemini AI assistant endpoint
- PDF prescriptions and payment receipts
- Seed script for demo departments, doctors, slots, appointments, payments, and reviews

## Local setup

```bash
npm install
cp .env.example .env
npm run seed
npm run dev
```

The API runs at `http://localhost:5000`. MongoDB must be reachable through `MONGODB_URI`.

The server resolves `.env` from the `caresync-server` package root (with a fallback to the current working directory), so it still loads the same file when started from a parent folder. Hosting provider environment variables take precedence over `.env`.

## Environment variables

```text
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:3000
SERVER_URL=http://localhost:5000
MONGODB_URI=
MONGODB_DB_NAME=caresync
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=http://localhost:5000
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GEMINI_API_KEY=
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_LIVE=false
PAYMENT_HOLD_MINUTES=15
IMGBB_API_KEY=
SEED_ADMIN_EMAIL=
SEED_ADMIN_PASSWORD=
SEED_ADMIN_NAME=
```

Use a strong, random `BETTER_AUTH_SECRET`. Do not commit `.env`. `.env.example` contains placeholders only.

### SSLCommerz

1. Create a sandbox merchant account at https://developer.sslcommerz.com/ and copy the sandbox Store ID and Store Password into `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` in `caresync-server/.env`. Keep `SSLCOMMERZ_IS_LIVE=false` until live credentials are configured.
2. Leave `SERVER_URL` as the public base URL of this API server. Locally it is `http://localhost:5000`. In production it must be the deployed HTTPS backend URL; localhost callback URLs are rejected in production.
3. Restart the server. Startup logs only report whether each credential is set (never their values), the mode, callback base URL, and which env file was loaded.
4. Payment API: `POST /api/payments/initiate` (authenticated patient), callbacks `POST /api/payments/success`, `/fail`, `/cancel`, and `/ipn`. Amounts are read from MongoDB, and success/IPN callbacks are verified server-side through the SSLCommerz validation API before a payment is marked `PAID` and an appointment `CONFIRMED`.

SSLCommerz credentials are optional for local demo mode, but online payment returns HTTP 503 with a clear configuration error until both `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` contain real values.

## API checks

```bash
npm run build
npm run lint
curl http://localhost:5000/api/health
```

## Deployment

Deploy to Render as a Node web service. Set all environment variables through the hosting provider, use MongoDB Atlas, configure `CLIENT_URL`, `SERVER_URL`, and `BETTER_AUTH_URL` to production origins, keep `SSLCOMMERZ_IS_LIVE=false` for sandbox or `true` only with live credentials, enable secure cookies through `NODE_ENV=production`, and add the production Better Auth trusted origin.

SSLCommerz callbacks use `SERVER_URL` (`/api/payments/success`, `/fail`, `/cancel`, `/ipn`). For server-to-server IPN delivery to work, `SERVER_URL` must be publicly reachable over HTTPS. For local testing, use a tunnel that forwards to `http://localhost:5000` and set `SERVER_URL` to that public HTTPS URL; otherwise the browser redirect back to localhost works but SSLCommerz's server IPN cannot reach your machine.
