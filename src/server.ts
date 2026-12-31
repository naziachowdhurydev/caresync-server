import { createApp } from "./app";
import { getAuth } from "./config/auth";
import { connectDatabase } from "./config/db";
import { env } from "./config/env";

async function bootstrap(): Promise<void> {
  try {
    await connectDatabase(env.mongoUri, env.mongoDbName);
    const auth = getAuth();
    const app = createApp(auth);

    app.listen(env.port, () => {
      console.log(`CareSync server listening on port ${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void bootstrap();
