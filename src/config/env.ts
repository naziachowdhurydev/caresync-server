import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

function resolveEnvPath(): string | null {
  // Resolve from the server package root so scripts started from another cwd
  // still load CareSync-Server/.env. In production, hosting env vars are used.
  const candidates = [
    path.resolve(__dirname, "../../.env"),
    path.resolve(process.cwd(), ".env"),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

const envPath = resolveEnvPath();
if (envPath) {
  dotenv.config({ path: envPath });
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

function isPlaceholder(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length === 0 ||
    normalized === "your-sandbox-store-id" ||
    normalized === "your-sandbox-store-password" ||
    normalized === "placeholder" ||
    normalized === "changeme"
  );
}

function credential(name: string): string {
  const value = clean(process.env[name]);
  return isPlaceholder(value) ? "" : value;
}

function parseBoolean(value: string | undefined): boolean {
  const normalized = clean(value).toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(clean(value));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function required(name: string): string {
  const value = clean(process.env[name]);
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function isLocalhostUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return true;
  }
}

const port = parsePositiveInt(process.env.PORT, 5000);
const betterAuthUrl = (clean(process.env.BETTER_AUTH_URL) || `http://localhost:${port}`).replace(/\/$/, "");
const serverUrl = (clean(process.env.SERVER_URL) || betterAuthUrl).replace(/\/$/, "");
const clientUrl = (clean(process.env.CLIENT_URL) || "http://localhost:3000").replace(/\/$/, "");
const sslcommerzStoreId = credential("SSLCOMMERZ_STORE_ID");
const sslcommerzStorePassword = credential("SSLCOMMERZ_STORE_PASSWORD");
const sslcommerzIsLive = parseBoolean(process.env.SSLCOMMERZ_IS_LIVE);

export const env = {
  nodeEnv: clean(process.env.NODE_ENV) || "development",
  port,
  clientUrl,
  serverUrl,
  mongoUri: required("MONGODB_URI"),
  mongoDbName: clean(process.env.MONGODB_DB_NAME) || "caresync",
  betterAuthSecret: required("BETTER_AUTH_SECRET"),
  betterAuthUrl,
  googleClientId: clean(process.env.GOOGLE_CLIENT_ID),
  googleClientSecret: clean(process.env.GOOGLE_CLIENT_SECRET),
  geminiApiKey: clean(process.env.GEMINI_API_KEY),
  sslcommerzStoreId,
  sslcommerzStorePassword,
  sslcommerzIsLive,
  paymentHoldMinutes: parsePositiveInt(process.env.PAYMENT_HOLD_MINUTES, 15),
  imgbbApiKey: clean(process.env.IMGBB_API_KEY),
};

export const isProduction = env.nodeEnv === "production";

export const paymentConfigDiagnostics = {
  envFile: envPath ?? "process environment only",
  storeIdPresent: Boolean(sslcommerzStoreId),
  storePasswordPresent: Boolean(sslcommerzStorePassword),
  configured: Boolean(sslcommerzStoreId && sslcommerzStorePassword),
  mode: sslcommerzIsLive ? "live" : "sandbox",
  callbackBaseUrl: serverUrl,
  callbackUrlIsLocalhost: isLocalhostUrl(serverUrl),
};

/** Logs only configuration presence, never credential values. */
export function logPaymentConfiguration(paymentServiceInitialized: boolean): void {
  const status = paymentConfigDiagnostics;
  console.log("SSLCommerz Configuration:");
  console.log(`Store ID detected: ${status.storeIdPresent}`);
  console.log(`Store Password detected: ${status.storePasswordPresent}`);
  console.log(`Sandbox mode: ${!env.sslcommerzIsLive}`);
  console.log(`Payment service initialized: ${paymentServiceInitialized}`);
  console.log(`Environment file: ${status.envFile}`);
  if (status.callbackUrlIsLocalhost) {
    console.warn(
      "SSLCommerz callbacks cannot reach a localhost backend from the hosted gateway. Set SERVER_URL to a public HTTPS backend URL or tunnel.",
    );
  }
}
