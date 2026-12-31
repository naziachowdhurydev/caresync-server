import { Router } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { SavedDoctorModel } from "./savedDoctor.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { ApiError } from "../../utils/ApiError.js";

export const savedDoctorRouter = Router();
savedDoctorRouter.use(authenticate, authorize("USER"));

savedDoctorRouter.get(
  "/",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const docs = await SavedDoctorModel.find({ patientId: req.user!.id })
      .populate("doctorId")
      .sort({ createdAt: -1 })
      .lean();
    const data = docs.map((d) => d.doctorId).filter(Boolean);
    sendResponse({ res, statusCode: 200, message: "Saved specialists retrieved successfully", data });
  }),
);

savedDoctorRouter.post(
  "/:doctorId",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doctor = await DoctorModel.findById(req.params.doctorId).lean();
    if (!doctor) throw new ApiError(404, "Doctor not found.");
    const data = await SavedDoctorModel.findOneAndUpdate(
      { patientId: req.user!.id, doctorId: doctor._id },
      { $setOnInsert: { patientId: req.user!.id, doctorId: doctor._id } },
      { upsert: true, new: true },
    ).lean();
    sendResponse({ res, statusCode: 201, message: "Specialist saved successfully", data });
  }),
);

savedDoctorRouter.delete(
  "/:doctorId",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    await SavedDoctorModel.findOneAndDelete({ patientId: req.user!.id, doctorId: req.params.doctorId });
    sendResponse({ res, statusCode: 200, message: "Specialist removed successfully" });
  }),
);
