import dotenv from "dotenv";
import path from "node:path";

dotenv.config({
  path: path.resolve(process.cwd(), ".env"),
});

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const port = Number(process.env.PORT ?? 5000);
const betterAuthUrl = (process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
const serverUrl = (process.env.SERVER_URL ?? betterAuthUrl).replace(/\/$/, "");
const clientUrl = (process.env.CLIENT_URL ?? "http://localhost:3000").replace(/\/$/, "");

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port,
  clientUrl,
  serverUrl,
  mongoUri: required("MONGODB_URI"),
  mongoDbName: process.env.MONGODB_DB_NAME?.trim() || "caresync",
  betterAuthSecret: required("BETTER_AUTH_SECRET"),
  betterAuthUrl,
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  sslcommerzStoreId: process.env.SSLCOMMERZ_STORE_ID?.trim() ?? "",
  sslcommerzStorePassword: process.env.SSLCOMMERZ_STORE_PASSWORD?.trim() ?? "",
  sslcommerzIsLive: process.env.SSLCOMMERZ_IS_LIVE === "true",
  paymentHoldMinutes: Math.max(1, Number(process.env.PAYMENT_HOLD_MINUTES ?? 15) || 15),
  imgbbApiKey: process.env.IMGBB_API_KEY ?? "",
};

export const isProduction = env.nodeEnv === "production";
