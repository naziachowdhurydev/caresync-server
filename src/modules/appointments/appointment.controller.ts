import { Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import {
  createAppointment,
  getAppointmentById,
  listAllAppointments,
  listDoctorAppointments,
  listMyAppointments,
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
  const data = await listDoctorAppointments(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Appointments retrieved successfully", data });
});

export const getAppointmentsAdmin = asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const data = await listAllAppointments();
  sendResponse({ res, statusCode: 200, message: "Appointments retrieved successfully", data });
});

export const getAppointment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getAppointmentById(req.user!, req.params.id);
  sendResponse({ res, statusCode: 200, message: "Appointment retrieved successfully", data });
});

export const patchAppointmentStatus = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateAppointmentStatus({
    appointmentId: req.params.id,
    actor: req.user!,
    status: req.body?.status,
  });
  sendResponse({ res, statusCode: 200, message: "Appointment updated successfully", data });
});
