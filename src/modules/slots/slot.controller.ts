import { Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import {
  createSlot,
  deleteSlot,
  getSlotAvailability,
  listDoctorSlots,
  listMySlots,
  updateSlot,
} from "./slot.service.js";

export const postSlot = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await createSlot(req.user!.id, req.body);
  sendResponse({ res, statusCode: 201, message: "Slot created successfully", data });
});

export const getMySlots = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await listMySlots(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Slots retrieved successfully", data });
});

export const getDoctorSlots = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const date = typeof req.query.date === "string" ? req.query.date : undefined;
  const mode = typeof req.query.mode === "string" ? req.query.mode : undefined;
  const data = await listDoctorSlots(req.params.doctorId, date, mode);
  sendResponse({ res, statusCode: 200, message: "Slots retrieved successfully", data });
});

export const getSlotAvailabilityHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getSlotAvailability(req.params.id);
  sendResponse({ res, statusCode: 200, message: "Slot availability retrieved successfully", data });
});

export const patchSlot = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateSlot(req.user!.id, req.params.id, req.body);
  sendResponse({ res, statusCode: 200, message: "Slot updated successfully", data });
});

export const removeSlot = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await deleteSlot(req.user!.id, req.params.id);
  sendResponse({ res, statusCode: 200, message: "Slot deleted successfully" });
});
