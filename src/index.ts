import express from "express";
import type { Application } from "express";

const app = express();
let applicationPromise: Promise<Application> | undefined;

async function initializeApplication(): Promise<Application> {
  const [
    { env, logPaymentConfiguration },
    { connectDatabase },
    { getAuth },
    { createApp },
    { initializePaymentService },
  ] = await Promise.all([
    import("./config/env.js"),
    import("./config/db.js"),
    import("./config/auth.js"),
    import("./createApp.js"),
    import("./modules/payments/payment.service.js"),
  ]);

  const paymentServiceInitialized = initializePaymentService();
  logPaymentConfiguration(paymentServiceInitialized);
  await connectDatabase(env.mongoUri, env.mongoDbName);
  return createApp(getAuth());
}

function getApplication(): Promise<Application> {
  if (!applicationPromise) {
    applicationPromise = initializeApplication().catch((error: unknown) => {
      applicationPromise = undefined;
      throw error;
    });
  }
  return applicationPromise;
}

app.use((req, res, next) => {
  void getApplication()
    .then((readyApp) => readyApp(req, res, next))
    .catch((error: unknown) => {
      const errorName = error instanceof Error ? error.name : "UnknownError";
      console.error(`Vercel API initialization failed (${errorName}).`);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "API initialization failed. Check server configuration and runtime logs.",
        });
      }
    });
});

export default app;
