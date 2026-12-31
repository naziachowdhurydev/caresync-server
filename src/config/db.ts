import mongoose from "mongoose";

export async function connectDatabase(mongoUri: string, dbName: string): Promise<void> {
  mongoose.set("strictQuery", true);
  // MONGODB_URI may not include a database path (e.g. Atlas SRV URLs). Always bind
  // the connection to the configured database so all models and Better Auth share it.
  await mongoose.connect(mongoUri, { dbName });
  console.log(`MongoDB connected (database: ${dbName})`);
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
