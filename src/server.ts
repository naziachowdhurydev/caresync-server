import { env, logPaymentConfiguration } from "./config/env";
import { getAuth } from "./config/auth";
import { connectDatabase } from "./config/db";
import { initializePaymentService } from "./modules/payments/payment.service";
import { createApp } from "./app";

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
