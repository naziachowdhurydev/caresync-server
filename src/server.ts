import { createApp } from "./app";
import { connectDatabase } from "./config/db";
import { env } from "./config/env";

async function bootstrap(): Promise<void> {
  try {
    await connectDatabase(env.mongoUri);
    const app = createApp();

    app.listen(env.port, () => {
      console.log(`CareSync server listening on port ${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void bootstrap();
