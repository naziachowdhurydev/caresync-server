import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import {
  DoctorQuery,
  getDoctorById,
  getDoctorByUserId,
  getMyNotificationPreferences,
  listDoctors,
  listDoctorsByDepartment,
  listFeaturedDoctors,
  upsertMyDoctorProfile,
  updateMyNotificationPreferences,
} from "./doctor.service.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { PlatformSettingsModel } from "../admin/platform-settings.model.js";

function readDoctorQuery(req: Request): DoctorQuery {
  const query: DoctorQuery = {};
  const fields: Array<keyof DoctorQuery> = [
    "search",
    "department",
    "location",
    "gender",
    "minFee",
    "maxFee",
    "minRating",
    "sortBy",
    "sortOrder",
    "page",
    "limit",
  ];
  for (const field of fields) {
    const value = req.query[field];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new ApiError(400, `${field} must be a single value.`);
    query[field] = value;
  }
  return query;
}

export const getDoctors = asyncHandler(async (req: Request, res: Response) => {
  const result = await listDoctors(readDoctorQuery(req));
  sendResponse({
    res,
    statusCode: 200,
    message: "Doctors retrieved successfully",
    data: result.data,
    meta: result.meta,
  });
});

export const getFeaturedDoctors = asyncHandler(async (req: Request, res: Response) => {
  const result = await listFeaturedDoctors(readDoctorQuery(req));
  sendResponse({
    res,
    statusCode: 200,
    message: "Featured doctors retrieved successfully",
    data: result.data,
    meta: result.meta,
  });
});

export const getDoctorsByDepartment = asyncHandler(async (req: Request, res: Response) => {
  const result = await listDoctorsByDepartment(req.params.slug, readDoctorQuery(req));
  sendResponse({
    res,
    statusCode: 200,
    message: "Department doctors retrieved successfully",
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

export const getMyDoctorFeeLimit = asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const settings = await PlatformSettingsModel.findOne({ key: "platform" }).select("maxConsultationFee").lean();
  sendResponse({
    res,
    statusCode: 200,
    message: "Consultation fee limit retrieved successfully",
    data: { maxConsultationFee: settings?.maxConsultationFee ?? 100000 },
  });
});

export const getMyNotificationPreferencesHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getMyNotificationPreferences(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Notification preferences retrieved successfully", data });
});

export const patchMyNotificationPreferencesHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateMyNotificationPreferences(req.user!.id, req.body);
  sendResponse({ res, statusCode: 200, message: "Notification preferences updated successfully", data });
});

export const upsertMyDoctorProfileHandler = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await upsertMyDoctorProfile(
    {
      id: req.user!.id,
      email: req.user!.email,
      name: req.user!.name,
      image: req.user!.image,
      phone: req.user!.phone,
    },
    req.body,
  );
  sendResponse({ res, statusCode: 200, message: "Doctor profile saved successfully", data });
});
