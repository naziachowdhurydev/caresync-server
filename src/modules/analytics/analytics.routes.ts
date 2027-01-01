import { Router } from "express";
import mongoose from "mongoose";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { requireVerifiedOperator } from "../../middleware/requireVerifiedOperator.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { ApiError } from "../../utils/ApiError.js";

export const analyticsRouter = Router();

analyticsRouter.get(
  "/operator",
  authenticate,
  authorize("OPERATOR"),
  requireVerifiedOperator,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doctor = await DoctorModel.findOne({ userId: req.user!.id }).lean();
    if (!doctor) throw new ApiError(404, "Doctor profile not found.");

    const doctorObjectId = new mongoose.Types.ObjectId(String(doctor._id));

    const [summary] = await AppointmentModel.aggregate([
      { $match: { doctorId: doctorObjectId } },
      {
        $group: {
          _id: "$doctorId",
          totalAppointments: { $sum: 1 },
          completedAppointments: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
          totalRevenue: {
            $sum: {
              $cond: [{ $eq: ["$paymentStatus", "PAID"] }, "$totalAmount", 0],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalAppointments: 1,
          completedAppointments: 1,
          totalRevenue: 1,
        },
      },
    ]);

    const monthlyVolume = await AppointmentModel.aggregate([
      { $match: { doctorId: doctorObjectId } },
      {
        $group: {
          _id: { $substr: ["$appointmentDate", 0, 7] }, // YYYY-MM
          appointments: { $sum: 1 },
          revenue: {
            $sum: {
              $cond: [{ $eq: ["$paymentStatus", "PAID"] }, "$totalAmount", 0],
            },
          },
        },
      },
      { $project: { _id: 0, month: "$_id", appointments: 1, revenue: 1 } },
      { $sort: { month: 1 } },
    ]);

    sendResponse({
      res,
      statusCode: 200,
      message: "Operator analytics retrieved successfully",
      data: {
        totalAppointments: summary?.totalAppointments ?? 0,
        completedAppointments: summary?.completedAppointments ?? 0,
        totalRevenue: summary?.totalRevenue ?? 0,
        averageRating: doctor.ratingAverage ?? 0,
        monthlyVolume,
      },
    });
  }),
);
