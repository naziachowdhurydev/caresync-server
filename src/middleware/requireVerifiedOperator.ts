import { NextFunction, Response } from "express";
import { DoctorModel } from "../modules/doctors/doctor.model.js";
import { AuthenticatedRequest } from "../types/index.js";
import { ApiError } from "../utils/ApiError.js";

export async function requireVerifiedOperator(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.user) {
    next(new ApiError(401, "Authentication required."));
    return;
  }

  if (req.user.role !== "OPERATOR") {
    next();
    return;
  }

  try {
    const doctor = await DoctorModel.findOne({ userId: req.user.id })
      .select("verificationStatus")
      .lean();

    if (doctor?.verificationStatus !== "APPROVED") {
      next(
        new ApiError(
          403,
          "Your doctor profile must be approved before using this feature.",
        ),
      );
      return;
    }

    next();
  } catch (error) {
    next(error);
  }
}
