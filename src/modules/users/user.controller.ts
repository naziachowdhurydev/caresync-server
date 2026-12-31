import { Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { getMe, updateMe } from "./user.service.js";

export const getMyProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getMe(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Profile retrieved successfully", data });
});

export const patchMyProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateMe(req.user!.id, req.body);
  sendResponse({ res, statusCode: 200, message: "Profile updated successfully", data });
});
