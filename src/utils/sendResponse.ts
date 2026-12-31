import { Response } from "express";
import { ApiMeta } from "../types/index.js";

interface SendResponseOptions<T> {
  res: Response;
  statusCode: number;
  message: string;
  data?: T;
  meta?: ApiMeta;
}

export function sendResponse<T>({
  res,
  statusCode,
  message,
  data,
  meta,
}: SendResponseOptions<T>): void {
  res.status(statusCode).json({
    success: true,
    message,
    ...(data !== undefined ? { data } : {}),
    ...(meta ? { meta } : {}),
  });
}
