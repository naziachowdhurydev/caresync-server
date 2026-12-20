import cors from "cors";
import express, { Application, NextFunction, Request, Response } from "express";
import { toNodeHandler } from "better-auth/node";
import { AuthInstance } from "./config/auth";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { departmentRouter } from "./modules/departments/department.routes";
import { doctorRouter } from "./modules/doctors/doctor.routes";
import { userRouter } from "./modules/users/user.routes";
import { savedDoctorRouter } from "./modules/users/savedDoctor.routes";
import { contactRouter } from "./modules/contact/contact.routes";
import { slotRouter } from "./modules/slots/slot.routes";
import { appointmentRouter } from "./modules/appointments/appointment.routes";
import { aiRouter } from "./modules/ai/ai.routes";
import { analyticsRouter } from "./modules/analytics/analytics.routes";
import { adminRouter } from "./modules/admin/admin.routes";
import { paymentRouter } from "./modules/payments/payment.routes";
import { reviewRouter } from "./modules/reviews/review.routes";
import { prescriptionRouter } from "./modules/prescriptions/prescription.routes";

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
  app.use(securityHeaders);
  app.use(sensitiveRateLimit);

  const allowedOrigins = env.clientUrl
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error("Origin is not allowed by CORS."));
      },
      credentials: true,
    }),
  );

  // Parse JSON for auth routes so we can enforce password/role rules, then hand off to Better Auth.
  app.use("/api/auth", express.json());
  app.use("/api/auth", passwordComplexityGuard);
  app.all("/api/auth/*", toNodeHandler(auth));

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.get("/api/health", (_req, res) => {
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
  app.use("/api/ai", aiRouter);
  app.use("/api/contact", contactRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
