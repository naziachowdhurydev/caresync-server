import { NextFunction, Request, Response } from "express";
import { isProduction } from "../config/env";

export interface AppError extends Error {
  statusCode?: number;
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
}

export function errorHandler(
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const statusCode = err.statusCode ?? 500;
  const message = err.message || "Internal server error";

  if (!isProduction) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
}
