import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { getDoctorById, getDoctorByUserId, listDoctors, upsertMyDoctorProfile } from "./doctor.service.js";
import { AuthenticatedRequest } from "../../types/index.js";

export const getDoctors = asyncHandler(async (req: Request, res: Response) => {
  const result = await listDoctors(req.query as Record<string, string>);
  sendResponse({
    res,
    statusCode: 200,
    message: "Doctors retrieved successfully",
    data: result.data,
    meta: result.meta,
  });
});

export const getDoctor = asyncHandler(async (req: Request, res: Response) => {
  const data = await getDoctorById(req.params.id);
  sendResponse({ res, statusCode: 200, message: "Doctor retrieved successfully", data });
});

export const getMyDoctorProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getDoctorByUserId(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Doctor profile retrieved successfully", data });
});

export const upsertMyDoctorProfileHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await upsertMyDoctorProfile(
    { id: req.user!.id, email: req.user!.email, name: req.user!.name, image: req.user!.image },
    req.body,
  );
  sendResponse({ res, statusCode: 200, message: "Doctor profile saved successfully", data });
});
