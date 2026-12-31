import { Request } from "express";

export type UserRole = "USER" | "OPERATOR" | "ADMIN";

export type DoctorStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";

export type AppointmentStatus =
  | "PENDING_PAYMENT"
  | "PENDING"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";

export type ConsultationMode = "ONLINE" | "IN_PERSON";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  image?: string | null;
  phone?: string | null;
  bio?: string | null;
  location?: string | null;
  status?: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export interface ApiMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data?: T;
  meta?: ApiMeta;
}
