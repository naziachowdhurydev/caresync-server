import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function resolveEnvPath(): string | null {
  const serverEnvPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.env");
  return fs.existsSync(serverEnvPath) ? serverEnvPath : null;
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
    normalized === "your_google_client_id" ||
    normalized === "your_google_client_secret" ||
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

function parseOrigins(values: Array<string | undefined>): string[] {
  const origins = new Set<string>();
  for (const value of values) {
    for (const candidate of clean(value).split(",")) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;

      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error("CORS origins must be valid HTTP or HTTPS origins.");
      }

      if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash
      ) {
        throw new Error("CORS origins must contain only an HTTP or HTTPS origin.");
      }

      origins.add(parsed.origin);
    }
  }
  return [...origins];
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
const nodeEnv = clean(process.env.NODE_ENV) || "development";
const serverUrl = (
  clean(process.env.SERVER_URL) ||
  clean(process.env.BETTER_AUTH_URL) ||
  (nodeEnv === "production" ? "" : `http://localhost:${port}`)
).replace(/\/$/, "");
const betterAuthUrl = (
  clean(process.env.BETTER_AUTH_URL) ||
  serverUrl ||
  (nodeEnv === "production" ? "" : `http://localhost:${port}`)
).replace(/\/$/, "");
const clientUrlConfig =
  clean(process.env.CLIENT_URL) || clean(process.env.FRONTEND_URL);
const clientUrl =
  parseOrigins([clientUrlConfig])[0] ??
  (nodeEnv === "production" ? "" : "http://localhost:3000");
const developmentOrigins =
  nodeEnv === "production"
    ? undefined
    : "http://localhost:3000,http://127.0.0.1:3000";
const hasPrimaryCorsConfig =
  Boolean(clean(process.env.CLIENT_URL)) ||
  Boolean(clean(process.env.CORS_ORIGINS));
const corsOrigins = parseOrigins([
  clientUrlConfig,
  process.env.CORS_ORIGINS,
  hasPrimaryCorsConfig ? undefined : process.env.CORS_ORIGIN,
  developmentOrigins,
]);
if (nodeEnv === "production" && corsOrigins.some(isLocalhostUrl)) {
  throw new Error("Production CORS origins must not use localhost.");
}
if (nodeEnv === "production" && clientUrl && isLocalhostUrl(clientUrl)) {
  throw new Error("The production client URL must not use localhost.");
}
const sslcommerzStoreId = credential("SSLCOMMERZ_STORE_ID");
const sslcommerzStorePassword = credential("SSLCOMMERZ_STORE_PASSWORD");
const sslcommerzIsLive = parseBoolean(process.env.SSLCOMMERZ_IS_LIVE);

export const env = {
  nodeEnv,
  port,
  clientUrl,
  corsOrigins,
  serverUrl,
  mongoUri: required("MONGODB_URI"),
  mongoDbName: clean(process.env.MONGODB_DB_NAME) || "caresync",
  betterAuthSecret: required("BETTER_AUTH_SECRET"),
  betterAuthUrl,
  googleClientId: credential("GOOGLE_CLIENT_ID"),
  googleClientSecret: credential("GOOGLE_CLIENT_SECRET"),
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
