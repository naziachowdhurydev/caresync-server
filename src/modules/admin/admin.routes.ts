import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendResponse } from "../../utils/sendResponse";
import { UserModel } from "../users/user.model";
import { DoctorModel } from "../doctors/doctor.model";
import { AppointmentModel } from "../appointments/appointment.model";
import { PaymentModel } from "../payments/payment.model";
import { ApiError } from "../../utils/ApiError";

export const adminRouter = Router();
adminRouter.use(authenticate, authorize("ADMIN"));

adminRouter.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [totalUsers, totalDoctors, verifiedDoctors, pendingApplications, totalAppointments, revenueAgg] =
      await Promise.all([
        UserModel.countDocuments(),
        DoctorModel.countDocuments(),
        DoctorModel.countDocuments({ verificationStatus: "APPROVED" }),
        DoctorModel.countDocuments({ verificationStatus: "PENDING" }),
        AppointmentModel.countDocuments(),
        PaymentModel.aggregate([
          { $match: { status: "PAID" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ]),
      ]);

    sendResponse({
      res,
      statusCode: 200,
      message: "Admin overview retrieved successfully",
      data: {
        totalUsers,
        totalDoctors,
        verifiedDoctors,
        pendingApplications,
        totalAppointments,
        platformRevenue: revenueAgg[0]?.total ?? 0,
      },
    });
  }),
);

adminRouter.get(
  "/users",
  asyncHandler(async (_req, res) => {
    const data = await UserModel.find().sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Users retrieved successfully", data });
  }),
);

adminRouter.patch(
  "/users/:id",
  asyncHandler(async (req, res) => {
    const { role, status } = req.body as { role?: string; status?: string };
    const update: Record<string, string> = {};
    if (role && ["USER", "OPERATOR", "ADMIN"].includes(role)) update.role = role;
    if (status && ["ACTIVE", "SUSPENDED"].includes(status)) update.status = status;
    const user = await UserModel.findByIdAndUpdate(req.params.id, update, { new: true }).lean();
    if (!user) throw new ApiError(404, "User not found.");
    sendResponse({ res, statusCode: 200, message: "User updated successfully", data: user });
  }),
);

adminRouter.get(
  "/doctors",
  asyncHandler(async (_req, res) => {
    const data = await DoctorModel.find().sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Doctors retrieved successfully", data });
  }),
);

adminRouter.patch(
  "/doctors/:id/verification",
  asyncHandler(async (req, res) => {
    const { status } = req.body as { status?: string };
    if (!status || !["PENDING", "APPROVED", "REJECTED", "SUSPENDED"].includes(status)) {
      throw new ApiError(400, "Invalid verification status.");
    }
    const doctor = await DoctorModel.findByIdAndUpdate(req.params.id, { verificationStatus: status }, { new: true }).lean();
    if (!doctor) throw new ApiError(404, "Doctor not found.");
    sendResponse({ res, statusCode: 200, message: "Doctor verification updated successfully", data: doctor });
  }),
);

adminRouter.get(
  "/transactions",
  asyncHandler(async (_req, res) => {
    const data = await PaymentModel.find().sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Transactions retrieved successfully", data });
  }),
);
