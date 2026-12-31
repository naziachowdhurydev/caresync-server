import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import type { Db } from "mongodb";
import mongoose from "mongoose";
import { env } from "./env.js";

function sanitizeRole(value: unknown): "USER" | "OPERATOR" {
  return value === "OPERATOR" ? "OPERATOR" : "USER";
}

export function getAuth() {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB connection is not ready for Better Auth.");
  }

  // Mongoose bundles its own mongodb types; cast is safe because it's the same runtime Db.
  const authDb = db as unknown as Db;

  return betterAuth({
    appName: "CareSync",
    baseURL: env.betterAuthUrl,
    secret: env.betterAuthSecret,
    trustedOrigins: env.corsOrigins,
    database: mongodbAdapter(authDb),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      maxPasswordLength: 128,
    },
    socialProviders:
      env.googleClientId && env.googleClientSecret
        ? {
            google: {
              clientId: env.googleClientId,
              clientSecret: env.googleClientSecret,
            },
          }
        : {},
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: true,
          defaultValue: "USER",
          input: true,
        },
        phone: {
          type: "string",
          required: false,
          input: true,
        },
        location: {
          type: "string",
          required: false,
          input: true,
        },
        bio: {
          type: "string",
          required: false,
          input: true,
        },
        status: {
          type: "string",
          required: false,
          defaultValue: "ACTIVE",
          input: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const requestedRole = (user as { role?: unknown }).role;
            return {
              data: {
                ...user,
                role: sanitizeRole(requestedRole),
                status: "ACTIVE",
              },
            };
          },
        },
      },
    },
    advanced: {
      defaultCookieAttributes: {
        sameSite: env.nodeEnv === "production" ? "none" : "lax",
        secure: env.nodeEnv === "production",
      },
    },
  });
}

export type AuthInstance = ReturnType<typeof getAuth>;
