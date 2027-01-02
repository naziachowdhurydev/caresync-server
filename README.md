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
- Safe seed script for demo departments, doctors, and appointment slots

## Local setup

```bash
npm install
cp .env.example .env
npm run seed
npm run dev
```

The API runs at `http://localhost:5000`. MongoDB must be reachable through `MONGODB_URI`.

The server resolves `.env` from the `caresync-server` package root, so it loads the same file when started from any working directory. Hosting provider environment variables take precedence over `.env`.

### Safe demo catalog seeding

From the CareSync-Server root, run:

```bash
npm run seed
```

The script inserts any missing departments and catalog demo doctor profiles, updates only gender and portrait fields on matching demo-email profiles, and migrates the two known legacy demo portraits to their matching gender before assigning unused gender-matched portraits. Other profile fields are preserved. It creates the next seven days of missing slots for approved demo doctors; existing slots, including booked slots, are preserved. When an unbooked legacy string-ID slot duplicates an ObjectId slot, only the newer duplicate is deactivated, and slots overlapping another active slot are skipped. Slot creation is idempotent and uses Bangladesh-local dates and times. It also converts legacy string department references to their matching MongoDB ObjectIds without changing other doctor fields. The script does not create demo login accounts or modify existing user credentials.

To create the initial administrator during the same command, set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` in the server environment; `SEED_ADMIN_NAME` is optional. Better Auth creates and hashes the new account's credential. If an account with that email already exists, the script leaves it unchanged and does not promote it. Keep these values server-side and never commit them.

## Environment variables

Copy `.env.example` to `.env` for local development. In Vercel, add production values under **Project Settings → Environment Variables**; never upload `.env`.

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

### Better Auth JWT and API authorization

- Better Auth remains the sole authentication source. It serves the session cookie and a short-lived 15-minute JWT at `GET /api/auth/token`; the public signing keys are at `GET /api/auth/jwks`.
- The JWT includes only the user subject and Better Auth session ID. Protected Express routes verify signature, expiration, issuer, and audience through the Better Auth JWT plugin, then require the associated MongoDB session to remain active and load the current user role/status from MongoDB.
- Existing Better Auth cookie sessions remain accepted for compatibility. Client API requests send `Authorization: Bearer <token>` only to the configured backend and only for protected routes; tokens stay in memory and are cleared on logout/401.
- Dashboard, profile, and payment pages gate content until the session is checked. Backend authentication and role/ownership checks remain authoritative. Operator-only scheduling, appointment, analytics, and prescription actions require an approved doctor profile; application/profile editing remains available while pending.
- Protected API groups include appointments, patient profile/saved doctors, payment initiation/history/status, prescriptions, admin operations, operator slots/analytics, and review creation. Public doctor/department discovery and SSLCommerz callbacks remain public; payment callbacks still verify payment server-side, and private status data is restricted to its owner.
- No JWT-specific environment variable or database migration is needed. The plugin stores signing keys in MongoDB's Better Auth `jwks` collection and rotates them on the configured schedule. Because Better Auth encrypts private signing keys with `BETTER_AUTH_SECRET`, rotating that secret also requires rotating the stored JWKS keys; otherwise existing private keys cannot be decrypted.

### SSLCommerz

1. Create a sandbox merchant account at https://developer.sslcommerz.com/ and add the sandbox Store ID and Store Password as `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` in the Vercel backend project's environment settings. Keep `SSLCOMMERZ_IS_LIVE=false` until live credentials are configured.
2. Leave `SERVER_URL` as the public base URL of this API server. Locally it is `http://localhost:5000`. In production it must be the deployed HTTPS backend URL; localhost callback URLs are rejected in production.
3. Redeploy after changing environment values. Startup logs report whether each credential is set (never their values), the mode, callback base URL, and which env file was loaded.
4. Payment API: `POST /api/payments/initiate` (authenticated patient), callbacks `POST /api/payments/success`, `/fail`, `/cancel`, and `/ipn`. Amounts are read from MongoDB, and success/IPN callbacks are verified server-side through the SSLCommerz validation API before a payment is marked `PAID` and an appointment `CONFIRMED`.

SSLCommerz credentials are optional for local demo mode, but online payment returns HTTP 503 with a clear configuration error until both `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` contain real values.

## API checks

```bash
npm run build
npm run lint
curl http://localhost:5000/api/health
```

## Vercel deployment

The Vercel Express adapter uses `src/index.ts`, which exports the Express application and initializes MongoDB, Better Auth, and SSLCommerz lazily once per warm function instance. `src/server.ts` remains the local `app.listen` entrypoint.

1. From the CareSync-Server root, use the Vercel CLI logged into the `naziachowdhurydev` account. Create or select the `caresync-server` project and keep the root directory at the repository root.
2. Deploy with `vercel deploy`. Vercel detects the Express entrypoint; no long-running server or custom output directory is needed. The first deployment may target production.
3. In the Vercel backend project, add these environment variables before testing API requests:

   ```text
   NODE_ENV=production
   MONGODB_URI=<MongoDB Atlas connection string>
   MONGODB_DB_NAME=caresync
   BETTER_AUTH_SECRET=<long random secret>
   BETTER_AUTH_URL=https://caresync-server-six.vercel.app
   SERVER_URL=https://caresync-server-six.vercel.app
   FRONTEND_URL=https://caresync-client-sigma.vercel.app
   CORS_ORIGIN=https://caresync-client-sigma.vercel.app
   SSLCOMMERZ_IS_LIVE=false
   ```

   Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` only if enabling Google sign-in. `GEMINI_API_KEY` and `IMGBB_API_KEY` are optional until those features are used. Do not set `PORT` or put backend secrets in the client project.
4. Vercel builds do not need MongoDB or SSLCommerz credentials. API requests require the runtime variables; after adding them, redeploy from the backend project's **Deployments** page or run `vercel deploy --prod` from this folder.
5. Verify the actual deployment at `/health` and `/api/health`. Both routes are served through the Express function.

## MongoDB Atlas

1. Create/use an Atlas database user with only the required database permissions; do not reuse an account owner password.
2. Configure Atlas Network Access for Vercel function egress. Use a Vercel static-egress option where available; if your plan has no fixed egress addresses, choose a network policy you explicitly accept rather than assuming a stable IP.
3. Copy the Atlas `mongodb+srv://` URI into the backend project's Vercel `MONGODB_URI` setting, URL-encoding special characters in the database username/password. Keep the URI out of source, logs, and the frontend.
4. The server connects with `MONGODB_URI` and `MONGODB_DB_NAME`; indexes are initialized from the existing schemas. If legacy duplicate slot records prevent the unique slot index, startup logs a warning, preserves all records, and continues. Resolve those duplicates and restart to enable that constraint. No seed or drop operation is part of deployment.

## Better Auth and Google OAuth

- Set `BETTER_AUTH_URL` and `SERVER_URL` to the actual backend Vercel origin and `FRONTEND_URL`/`CORS_ORIGIN` to the exact frontend origin(s), with no path or wildcard.
- `SameSite=None; Secure` cookies support cross-origin requests over HTTPS. Browsers may restrict third-party cookies across unrelated deployment domains; custom frontend/API domains under the same registrable domain are preferable for session persistence.
- The Express app mounts Better Auth at `/api/auth`; `BETTER_AUTH_URL` is the backend origin without a path. Therefore, the Google redirect URI is:

  ```text
  Local:      http://localhost:5000/api/auth/callback/google
  Production: https://caresync-server-six.vercel.app/api/auth/callback/google
  ```

- The production backend origin above responds at `/api/health`. The active frontend project alias verified in Vercel is `https://caresync-client-sigma.vercel.app`.
- In Google Cloud Console, create an OAuth consent screen and a Web application OAuth client. Add `http://localhost:3000` and the confirmed production frontend origin as authorized JavaScript origins. Add the exact local and production redirect URIs above as authorized redirect URIs.
- Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the backend environment only. In Vercel, configure them with `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `FRONTEND_URL`, and `CORS_ORIGIN` under the CareSync-Server project, then redeploy the backend. The client uses its existing `NEXT_PUBLIC_API_URL` and must not contain OAuth secrets.
- Account linking only accepts a matching Google identity when Google reports the email as verified. New social accounts receive `USER`; the server-side user creation hook does not accept `ADMIN`, and a Google sign-in does not submit a role.
- Login/register OAuth returns to a validated internal `callbackURL` when one was requested, or `/dashboard` otherwise; the dashboard route selects the destination from the authenticated role. OAuth errors return to `/login` while retaining only a safe internal callback. Better Auth validates frontend origins against the configured trusted origins.

## SSLCommerz sandbox

1. After the backend has a public HTTPS Vercel URL, set `SERVER_URL` and `BETTER_AUTH_URL` to that origin. Success, failure, cancellation, and IPN callback endpoints use `/api/payments/success`, `/api/payments/fail`, `/api/payments/cancel`, and `/api/payments/ipn`.
2. Add sandbox `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` only to the backend Vercel project's environment settings. Keep `SSLCOMMERZ_IS_LIVE=false`.
3. Test with a valid patient appointment after the database and auth variables are set. SSLCommerz callbacks need a publicly reachable HTTPS backend; localhost is not valid in deployment.

Missing SSLCommerz credentials do not block build or server startup; payment initiation returns a configuration error while other API functionality remains available. The frontend displays backend errors and does not synthesize payment success.

## Production checks

```bash
npm run lint
npm run build
npm start
```

`npm run lint` is the TypeScript no-emit check. `npm run build` compiles both the serverless entrypoint and the local server. Cloud deployment, Atlas connectivity, OAuth, and real SSLCommerz transactions must still be verified in their respective accounts.
