import { Router } from "express";
import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { ReviewModel } from "./review.model.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";

export const reviewRouter = Router();

reviewRouter.get(
  "/doctor/:doctorId",
  asyncHandler(async (req, res) => {
    const { doctorId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(doctorId)) throw new ApiError(400, "Invalid doctor ID.");
    const data = await ReviewModel.find({ doctorId, isHidden: { $ne: true } })
      .sort({ createdAt: -1 })
      .lean();
    sendResponse({ res, statusCode: 200, message: "Reviews retrieved successfully", data });
  }),
);

reviewRouter.post(
  "/",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { appointmentId, rating, comment } = req.body as { appointmentId?: string; rating?: number; comment?: string };
    if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) throw new ApiError(400, "Valid appointment ID is required.");
    const ratingNum = Number(rating);
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) throw new ApiError(400, "Rating must be between 1 and 5.");
    if (!comment?.trim()) throw new ApiError(400, "Comment is required.");

    const appointment = await AppointmentModel.findById(appointmentId);
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (appointment.patientId !== req.user!.id) throw new ApiError(403, "You can only review your own appointment.");
    if (appointment.status !== "COMPLETED") throw new ApiError(400, "Only completed appointments can be reviewed.");
    if (appointment.paymentStatus !== "PAID") throw new ApiError(400, "Only paid appointments can be reviewed.");

    const existing = await ReviewModel.findOne({ appointmentId: appointment._id }).lean();
    if (existing) throw new ApiError(409, "This appointment has already been reviewed.");

    const review = await ReviewModel.create({
      doctorId: appointment.doctorId,
      patientId: appointment.patientId,
      patientName: appointment.patientName,
      appointmentId: appointment._id,
      rating: ratingNum,
      comment: comment.trim(),
    });

    const [stats] = await ReviewModel.aggregate([
      { $match: { doctorId: appointment.doctorId, isHidden: { $ne: true } } },
      { $group: { _id: "$doctorId", avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);
    await DoctorModel.findByIdAndUpdate(appointment.doctorId, {
      $set: { ratingAverage: Number((stats?.avg ?? ratingNum).toFixed(2)), ratingCount: stats?.count ?? 1 },
    });

    sendResponse({ res, statusCode: 201, message: "Review submitted successfully", data: review });
  }),
);
