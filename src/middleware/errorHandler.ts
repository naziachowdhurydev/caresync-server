import { NextFunction, Request, Response } from "express";
import { isProduction } from "../config/env.js";

export interface AppError extends Error {
  statusCode?: number;
  code?: number;
  type?: string;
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
  let statusCode = err.statusCode ?? 500;
  let message = err.message || "Internal server error";

  if (!err.statusCode) {
    if (err.name === "CastError") {
      statusCode = 400;
      message = "Invalid identifier.";
    } else if (err.name === "ValidationError") {
      statusCode = 400;
      message = err.message || "Validation failed.";
    } else if (err.code === 11000) {
      statusCode = 409;
      message = "A record with the same unique value already exists.";
    } else if (err.type === "entity.parse.failed") {
      statusCode = 400;
      message = "Invalid JSON request body.";
    }
  }

  if (!isProduction) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
}
