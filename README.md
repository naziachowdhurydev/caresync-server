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

Copy `.env.example` to `.env` for local development. In Render, set the corresponding values in the service Environment settings; do not upload `.env`.

```dotenv
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://localhost:3000
CORS_ORIGIN=http://localhost:3000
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

Use a strong, unique `BETTER_AUTH_SECRET`. `MONGODB_URI` and `BETTER_AUTH_SECRET` are required at runtime. Google, Gemini, image-hosting, and SSLCommerz credentials are optional until those features are configured. SSLCommerz secrets belong only in the backend environment.

`FRONTEND_URL` is the primary frontend origin. `CORS_ORIGIN` accepts exact comma-separated HTTP(S) origins; paths, wildcard, and localhost production origins are rejected. `CLIENT_URL` remains supported as a legacy alias. Production cookies use `Secure` and `SameSite=None` for cross-origin API calls. The client sends credentials; do not use wildcard CORS origins.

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

## Render deployment

1. Push/import the CareSync-Server repository into Render and create a **Web Service**.
2. Set **Root Directory** to `caresync-server` if both projects share a repository; otherwise use the server repository root.
3. Select Node.js and a supported Node 20+ runtime. Use:

   ```text
   Build Command: npm ci && npm run build
   Start Command: npm start
   Health Check Path: /health
   ```

   `npm start` runs the compiled `dist/server.js`; the service binds to Render’s `PORT` on `0.0.0.0`.
4. Add the environment variables below in Render before expecting the service to become healthy:

   ```text
   NODE_ENV=production
   MONGODB_URI=<MongoDB Atlas connection string>
   MONGODB_DB_NAME=caresync
   BETTER_AUTH_SECRET=<long random secret>
   BETTER_AUTH_URL=https://<render-service>.onrender.com
   SERVER_URL=https://<render-service>.onrender.com
   FRONTEND_URL=https://<vercel-project>.vercel.app
   CORS_ORIGIN=https://<vercel-project>.vercel.app
   SSLCOMMERZ_IS_LIVE=false
   ```

   `PORT` is supplied by Render. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` if enabling Google sign-in; add `GEMINI_API_KEY` and `IMGBB_API_KEY` only when those features are needed. SSLCommerz Store ID and Password can remain unset until sandbox payments are enabled.
5. Deploy, then confirm `https://<render-service>.onrender.com/health` returns a successful health response. The existing `/api/health` endpoint remains available too.

## MongoDB Atlas

1. Create/use an Atlas database user with only the required database permissions; do not reuse an account owner password.
2. Add the Render service’s outbound IP addresses to Atlas Network Access. If the Render plan does not provide stable outbound IPs, use a suitable static-egress option or a narrowly scoped network policy; `0.0.0.0/0` is less restrictive and should only be used when you accept that exposure.
3. Copy the Atlas `mongodb+srv://` URI into Render’s `MONGODB_URI` setting, URL-encoding special characters in the database username/password. Keep the URI out of source, logs, and the frontend.
4. The server connects with `MONGODB_URI` and `MONGODB_DB_NAME`; indexes are initialized from the existing schemas. If legacy duplicate slot records prevent the unique slot index, startup logs a warning, preserves all records, and continues. Resolve those duplicates and restart to enable that constraint. No seed or drop operation is part of deployment.

## Better Auth and Google OAuth

- Set `BETTER_AUTH_URL` to the public Render API origin and `FRONTEND_URL`/`CORS_ORIGIN` to the exact Vercel origin(s), with no path or wildcard.
- `SameSite=None; Secure` cookies support cross-origin requests over HTTPS. The browser sends credentials to the API; browsers may restrict third-party cookies when using unrelated `vercel.app` and `onrender.com` sites. For more reliable persistence, use custom frontend/API subdomains under the same registrable domain.
- If Google sign-in is enabled, register the backend callback URI `https://<render-service>.onrender.com/api/auth/callback/google` in Google Cloud OAuth settings and add the production frontend origin as an authorized JavaScript origin where required. Keep the client ID/secret only in Render settings.
- Login/register OAuth returns to the current frontend origin. Better Auth validates it against configured trusted origins.

## SSLCommerz sandbox

1. After the Render API has a public HTTPS URL, set `SERVER_URL` and `BETTER_AUTH_URL` to that origin. Success, failure, cancellation, and IPN callback endpoints are built from `SERVER_URL`: `/api/payments/success`, `/api/payments/fail`, `/api/payments/cancel`, and `/api/payments/ipn`.
2. Add sandbox `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` only to Render’s environment settings. Keep `SSLCOMMERZ_IS_LIVE=false`.
3. Confirm the sandbox merchant account accepts the callbacks and test with a valid patient appointment. SSLCommerz callbacks need a publicly reachable HTTPS backend; localhost is not valid in deployment.

Missing SSLCommerz credentials do not block build or server startup; payment initiation returns a configuration error while other API functionality remains available. The frontend displays backend errors and does not synthesize payment success.

## Production checks

```bash
npm run lint
npm run build
npm start
```

`npm run lint` is the TypeScript no-emit check. `npm run build` compiles the service, and `npm start` runs `dist/server.js`. Cloud deployment, Atlas connectivity, OAuth, and real SSLCommerz transactions must still be verified in their respective accounts.
