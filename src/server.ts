import { env, logPaymentConfiguration } from "./config/env.js";
import { getAuth } from "./config/auth.js";
import { connectDatabase } from "./config/db.js";
import { initializePaymentService } from "./modules/payments/payment.service.js";
import { createApp } from "./createApp.js";

async function bootstrap(): Promise<void> {
  try {
    const paymentServiceInitialized = initializePaymentService();
    logPaymentConfiguration(paymentServiceInitialized);
    await connectDatabase(env.mongoUri, env.mongoDbName);
    const auth = getAuth();
    const app = createApp(auth);

    app.listen(env.port, "0.0.0.0", () => {
      console.log(`CareSync server listening on port ${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void bootstrap();
