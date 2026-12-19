import { Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendResponse } from "../../utils/sendResponse";
import { AuthenticatedRequest } from "../../types";
import { getMe, updateMe } from "./user.service";

export const getMyProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await getMe(req.user!.id);
  sendResponse({ res, statusCode: 200, message: "Profile retrieved successfully", data });
});

export const patchMyProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateMe(req.user!.id, req.body);
  sendResponse({ res, statusCode: 200, message: "Profile updated successfully", data });
});
