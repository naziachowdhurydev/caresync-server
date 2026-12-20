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

## Environment variables

```text
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:3000
MONGODB_URI=
BETTER_AUTH_SECRET=
BETTER_AUTH_URL=http://localhost:5000
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GEMINI_API_KEY=
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_LIVE=false
IMGBB_API_KEY=
SEED_ADMIN_EMAIL=
SEED_ADMIN_PASSWORD=
SEED_ADMIN_NAME=
```

Use a strong, random `BETTER_AUTH_SECRET`. Do not commit `.env`. SSLCommerz and Gemini credentials are optional for local demo mode.

## API checks

```bash
npm run build
npm run lint
curl http://localhost:5000/api/health
```

## Deployment

Deploy to Render as a Node web service. Set all environment variables, use MongoDB Atlas, configure `CLIENT_URL` and `BETTER_AUTH_URL` to production origins, enable secure cookies through `NODE_ENV=production`, and add the production Better Auth trusted origin.
