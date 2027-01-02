import cors from "cors";
import express, { Application, NextFunction, Request, Response } from "express";
import { toNodeHandler } from "better-auth/node";
import type { AuthInstance } from "./config/auth.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { ApiError } from "./utils/ApiError.js";
import { departmentRouter } from "./modules/departments/department.routes.js";
import { doctorRouter } from "./modules/doctors/doctor.routes.js";
import { userRouter } from "./modules/users/user.routes.js";
import { savedDoctorRouter } from "./modules/users/savedDoctor.routes.js";
import { contactRouter } from "./modules/contact/contact.routes.js";
import { slotRouter } from "./modules/slots/slot.routes.js";
import { appointmentRouter } from "./modules/appointments/appointment.routes.js";
import { aiRouter } from "./modules/ai/ai.routes.js";
import { analyticsRouter } from "./modules/analytics/analytics.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { adminManagementRouter } from "./modules/admin/admin-management.routes.js";
import { paymentRouter } from "./modules/payments/payment.routes.js";
import { reviewRouter } from "./modules/reviews/review.routes.js";
import { prescriptionRouter } from "./modules/prescriptions/prescription.routes.js";

function passwordComplexityGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.path === "/sign-up/email" && req.method === "POST") {
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const hasUpper = /[A-Z]/.test(password);
    const hasLower = /[a-z]/.test(password);
    const hasMinLength = password.length >= 6;
    if (!hasUpper || !hasLower || !hasMinLength) {
      res.status(400).json({
        success: false,
        message:
          "Password must be at least 6 characters and include one uppercase and one lowercase letter.",
      });
      return;
    }

    const role = req.body?.role;
    if (role !== undefined && role !== "USER" && role !== "OPERATOR") {
      res.status(400).json({
        success: false,
        message: "Role must be USER or OPERATOR.",
      });
      return;
    }
  }
  next();
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-XSS-Protection", "0");
  next();
}

const sensitiveRequestCounts = new Map<string, { count: number; resetAt: number }>();
const paymentCallbackPaths = new Set([
  "/api/payments/success",
  "/api/payments/fail",
  "/api/payments/cancel",
  "/api/payments/ipn",
]);

function sensitiveRateLimit(req: Request, res: Response, next: NextFunction): void {
  if (!["/api/auth", "/api/payments", "/api/ai"].some((prefix) => req.path.startsWith(prefix))) {
    next();
    return;
  }

  const now = Date.now();
  const key = `${req.ip}:${req.path}`;
  const current = sensitiveRequestCounts.get(key);
  if (!current || current.resetAt <= now) {
    sensitiveRequestCounts.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (current.count >= 60) {
    res.status(429).json({
      success: false,
      message: "Too many requests. Please try again shortly.",
    });
    return;
  }
  current.count += 1;
  next();
}

export function createApp(auth: AuthInstance): Application {
  const app = express();

  app.disable("x-powered-by");
  if (env.nodeEnv === "production") {
    app.set("trust proxy", 1);
  }
  app.use(securityHeaders);
  app.use(sensitiveRateLimit);

  const corsMiddleware = cors({
    origin(origin, callback) {
      if (origin && env.corsOrigins.includes(origin)) {
        callback(null, origin);
        return;
      }
      callback(new ApiError(403, "Origin is not allowed by CORS."));
    },
    credentials: true,
  });
  app.use((req, res, next) => {
    const isPaymentCallback =
      req.method === "POST" && paymentCallbackPaths.has(req.path);
    if (!req.headers.origin || isPaymentCallback) {
      next();
      return;
    }
    corsMiddleware(req, res, next);
  });

  // Parse JSON for auth routes so we can enforce password/role rules, then hand off to Better Auth.
  app.use("/api/auth", express.json());
  app.use("/api/auth", passwordComplexityGuard);
  app.all("/api/auth/*", toNodeHandler(auth));

  app.use("/api/admin/doctors/image", express.json({ limit: "8mb" }));
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.get(["/health", "/api/health"], (_req, res) => {
    res.status(200).json({
      success: true,
      message: "CareSync API is running",
      data: {
        status: "ok",
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.use("/api/users", userRouter);
  app.use("/api/users/saved-doctors", savedDoctorRouter);
  app.use("/api/departments", departmentRouter);
  app.use("/api/doctors", doctorRouter);
  app.use("/api/slots", slotRouter);
  app.use("/api/appointments", appointmentRouter);
  app.use("/api/payments", paymentRouter);
  app.use("/api/reviews", reviewRouter);
  app.use("/api/prescriptions", prescriptionRouter);
  app.use("/api/analytics", analyticsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/admin", adminManagementRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/contact", contactRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
