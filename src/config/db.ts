import mongoose from "mongoose";

type MongoIndexDirection =
  | -1
  | 1
  | "2d"
  | "2dsphere"
  | "geoHaystack"
  | "hashed"
  | "text"
  | number;

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 11000,
  );
}

async function initializeIndexes(): Promise<void> {
  for (const modelName of mongoose.modelNames()) {
    const model = mongoose.model(modelName);
    for (const [fields, options] of model.schema.indexes()) {
      const mongoFields: Record<string, MongoIndexDirection> = {};
      for (const [field, direction] of Object.entries(fields)) {
        if (direction === "ascending" || direction === "asc") {
          mongoFields[field] = 1;
        } else if (direction === "descending" || direction === "desc") {
          mongoFields[field] = -1;
        } else {
          mongoFields[field] = direction;
        }
      }
      const { unique, ...optionsWithoutUnique } = options;
      const mongoOptions =
        unique === undefined
          ? optionsWithoutUnique
          : {
              ...optionsWithoutUnique,
              unique: Array.isArray(unique) ? true : unique,
            };

      try {
        await model.collection.createIndex(mongoFields, mongoOptions);
      } catch (error) {
        if (
          modelName === "Slot" &&
          options.unique === true &&
          isDuplicateKeyError(error)
        ) {
          console.warn(
            "Skipping the unique slot index because duplicate legacy slots exist. No records were changed; resolve duplicates and restart to enable it.",
          );
          continue;
        }
        throw error;
      }
    }
  }
}

export async function connectDatabase(mongoUri: string, dbName: string): Promise<void> {
  mongoose.set("strictQuery", true);
  mongoose.set("autoIndex", false);
  // MONGODB_URI may not include a database path (e.g. Atlas SRV URLs). Always bind
  // the connection to the configured database so all models and Better Auth share it.
  await mongoose.connect(mongoUri, { dbName });
  await initializeIndexes();
  console.log(`MongoDB connected (database: ${dbName})`);
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
