import { Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { ApiError } from "../../utils/ApiError.js";
import { isValidDateString } from "../../utils/dateTime.js";
import { AppointmentStatus } from "./appointment.model.js";
import {
  createAppointment,
  getAppointmentById,
  listAllAppointments,
  listDoctorAppointments,
  listDoctorPatients,
  listMyAppointments,
  markAppointmentArrived,
  updateAppointmentStatus,
} from "./appointment.service.js";

export const postAppointment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await createAppointment(req.user!, req.body);
  sendResponse({ res, statusCode: 201, message: "Appointment created successfully", data });
});

export const getMyAppointments = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await listMyAppointments(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Appointments retrieved successfully", data });
});

export const getDoctorQueue = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const date = queryValue(req.query.date);
  const status = queryValue(req.query.status);
  const validStatuses: AppointmentStatus[] = ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
  if (date && !isValidDateString(date)) throw new ApiError(400, "Date must use YYYY-MM-DD.");
  if (status && status !== "ALL" && !validStatuses.includes(status as AppointmentStatus)) {
    throw new ApiError(400, "Invalid appointment status.");
  }
  const data = await listDoctorAppointments(req.user!.id, {
    ...(date ? { date } : {}),
    ...(status && status !== "ALL" ? { status: status as AppointmentStatus } : {}),
  });
  sendResponse({ res, statusCode: 200, message: "Appointments retrieved successfully", data });
});

export const getDoctorPatients = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const page = positiveInteger(req.query.page, 1, 1_000_000);
  const limit = positiveInteger(req.query.limit, 20, 100);
  const search = queryValue(req.query.search).slice(0, 100);
  const status = queryValue(req.query.status);
  const validStatuses: AppointmentStatus[] = ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
  if (status && status !== "ALL" && !validStatuses.includes(status as AppointmentStatus)) {
    throw new ApiError(400, "Invalid appointment status.");
  }
  const result = await listDoctorPatients({
    doctorUserId: req.user!.id,
    page,
    limit,
    ...(search ? { search } : {}),
    ...(status && status !== "ALL" ? { status: status as AppointmentStatus } : {}),
  });
  sendResponse({
    res,
    statusCode: 200,
    message: "Doctor patients retrieved successfully",
    data: result.data,
    meta: result.meta,
  });
});

function queryValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveInteger(value: unknown, fallback: number, maximum: number): number {
  const raw = queryValue(value);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new ApiError(400, `Query value must be an integer from 1 to ${maximum}.`);
  }
  return parsed;
}

export const getAppointmentsAdmin = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { page = "1", limit = "20", search, doctor, patient, date, status, paymentStatus } = req.query;
  const dateValue = queryValue(date);
  if (dateValue) {
    const parsedDate = new Date(`${dateValue}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dateValue) ||
      !Number.isFinite(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== dateValue
    ) {
      throw new ApiError(400, "Date must use YYYY-MM-DD.");
    }
  }
  const validStatuses = ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
  const validPaymentStatuses = ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"];
  const statusValue = queryValue(status);
  const paymentStatusValue = queryValue(paymentStatus);
  if (statusValue && statusValue !== "ALL" && !validStatuses.includes(statusValue)) {
    throw new ApiError(400, "Invalid appointment status.");
  }
  if (paymentStatusValue && paymentStatusValue !== "ALL" && !validPaymentStatuses.includes(paymentStatusValue)) {
    throw new ApiError(400, "Invalid payment status.");
  }
  const doctorValue = queryValue(doctor);
  const patientValue = queryValue(patient);
  if (doctorValue.length > 120 || patientValue.length > 120) {
    throw new ApiError(400, "Name filters must be 120 characters or less.");
  }

  const result = await listAllAppointments({
    page: positiveInteger(page, 1, 1_000_000),
    limit: positiveInteger(limit, 20, 100),
    ...(queryValue(search) ? { search: queryValue(search).slice(0, 120) } : {}),
    ...(doctorValue ? { doctor: doctorValue } : {}),
    ...(patientValue ? { patient: patientValue } : {}),
    ...(dateValue ? { date: dateValue } : {}),
    ...(statusValue && statusValue !== "ALL" ? { status: statusValue as "PENDING_PAYMENT" | "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" } : {}),
    ...(paymentStatusValue && paymentStatusValue !== "ALL" ? { paymentStatus: paymentStatusValue as "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED" } : {}),
  });
  sendResponse({
    res,
    statusCode: 200,
    message: "Appointments retrieved successfully",
    data: result.items,
    meta: result.meta,
  });
});

export const getAppointment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getAppointmentById(req.user!, req.params.id);
  sendResponse({ res, statusCode: 200, message: "Appointment retrieved successfully", data });
});

export const patchAppointmentStatus = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  if (req.body?.cancellationReason !== undefined && typeof req.body.cancellationReason !== "string") {
    throw new ApiError(400, "Cancellation reason must be a string.");
  }
  const data = await updateAppointmentStatus({
    appointmentId: req.params.id,
    actor: req.user!,
    status: req.body?.status,
    cancellationReason: req.body?.cancellationReason,
  });
  sendResponse({ res, statusCode: 200, message: "Appointment updated successfully", data });
});

export const patchAppointmentArrival = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await markAppointmentArrived(req.params.id, req.user!);
  sendResponse({ res, statusCode: 200, message: "Patient arrival recorded successfully", data });
});
