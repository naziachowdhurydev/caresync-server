import { Router } from "express";
import mongoose, { Types } from "mongoose";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { PaymentModel } from "../payments/payment.model.js";
import { ReviewModel } from "../reviews/review.model.js";
import { isValidDateString, todayInDhaka } from "../../utils/dateTime.js";
import { OperatorNotificationModel } from "../notifications/notification.model.js";

export const analyticsRouter = Router();

analyticsRouter.use(authenticate, authorize("OPERATOR"));

async function getDoctor(userId: string) {
  return DoctorModel.findOne({ userId }).lean();
}

function verifiedPaymentPipeline(doctorId: mongoose.Types.ObjectId) {
  return [
    { $match: { doctorId, status: "PAID", validationStatus: "VALID" } },
    {
      $lookup: {
        from: AppointmentModel.collection.name,
        localField: "appointmentId",
        foreignField: "_id",
        as: "appointment",
      },
    },
    { $unwind: "$appointment" },
    { $match: { "appointment.doctorId": doctorId } },
    {
      $set: {
        paymentDate: { $ifNull: ["$paidAt", "$createdAt"] },
        doctorEarnings: { $ifNull: ["$appointment.doctorEarnings", 0] },
        platformFee: { $ifNull: ["$appointment.platformFee", 0] },
        breakdownKnown: {
          $and: [
            { $ne: [{ $type: "$appointment.doctorEarnings" }, "missing"] },
            { $ne: [{ $type: "$appointment.platformFee" }, "missing"] },
          ],
        },
      },
    },
    {
      $set: {
        paymentDateDhaka: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: "$paymentDate",
            timezone: "Asia/Dhaka",
          },
        },
      },
    },
  ];
}

async function getVerifiedEarnings(doctorId: mongoose.Types.ObjectId) {
  const today = todayInDhaka();
  const currentMonth = today.slice(0, 7);
  const [summary] = await PaymentModel.aggregate([
    ...verifiedPaymentPipeline(doctorId),
    {
      $group: {
        _id: null,
        completedPaidAppointments: {
          $sum: { $cond: [{ $eq: ["$appointment.status", "COMPLETED"] }, 1, 0] },
        },
        totalVerifiedAmount: { $sum: "$amount" },
        totalEarnings: { $sum: "$doctorEarnings" },
        totalPlatformFees: { $sum: "$platformFee" },
        unallocatedLegacyAmount: {
          $sum: { $cond: ["$breakdownKnown", 0, "$amount"] },
        },
        dailyEarnings: {
          $sum: { $cond: [{ $eq: ["$paymentDateDhaka", today] }, "$doctorEarnings", 0] },
        },
        monthlyEarnings: {
          $sum: {
            $cond: [
              { $eq: [{ $substr: ["$paymentDateDhaka", 0, 7] }, currentMonth] },
              "$doctorEarnings",
              0,
            ],
          },
        },
        verifiedPaymentCount: { $sum: 1 },
      },
    },
  ]);
  return {
    completedPaidAppointments: summary?.completedPaidAppointments ?? 0,
    totalVerifiedAmount: summary?.totalVerifiedAmount ?? 0,
    totalEarnings: summary?.totalEarnings ?? 0,
    totalPlatformFees: summary?.totalPlatformFees ?? 0,
    unallocatedLegacyAmount: summary?.unallocatedLegacyAmount ?? 0,
    dailyEarnings: summary?.dailyEarnings ?? 0,
    monthlyEarnings: summary?.monthlyEarnings ?? 0,
    verifiedPaymentCount: summary?.verifiedPaymentCount ?? 0,
  };
}

function emptyVerifiedEarnings() {
  return {
    completedPaidAppointments: 0,
    totalVerifiedAmount: 0,
    totalEarnings: 0,
    totalPlatformFees: 0,
    unallocatedLegacyAmount: 0,
    dailyEarnings: 0,
    monthlyEarnings: 0,
    verifiedPaymentCount: 0,
  };
}

interface TransactionFilters {
  from?: string;
  to?: string;
  status?: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
}

async function getRecentTransactions(doctorId: mongoose.Types.ObjectId, filters: TransactionFilters = {}) {
  const transactionMatch: Record<string, unknown> = {};
  if (filters.status) transactionMatch.status = filters.status;
  if (filters.from || filters.to) {
    transactionMatch.paymentDateDhaka = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.to ? { $lte: filters.to } : {}),
    };
  }
  return PaymentModel.aggregate([
    { $match: { doctorId } },
    {
      $lookup: {
        from: AppointmentModel.collection.name,
        localField: "appointmentId",
        foreignField: "_id",
        as: "appointment",
      },
    },
    { $unwind: "$appointment" },
    { $match: { "appointment.doctorId": doctorId } },
    {
      $set: {
        doctorEarnings: { $ifNull: ["$appointment.doctorEarnings", 0] },
        platformFee: { $ifNull: ["$appointment.platformFee", 0] },
      },
    },
    { $set: { paymentDate: { $ifNull: ["$paidAt", "$createdAt"] } } },
    {
      $set: {
        paymentDateDhaka: {
          $dateToString: { format: "%Y-%m-%d", date: "$paymentDate", timezone: "Asia/Dhaka" },
        },
      },
    },
    ...(Object.keys(transactionMatch).length ? [{ $match: transactionMatch }] : []),
    { $sort: { paymentDate: -1 } },
    { $limit: 100 },
    {
      $project: {
        _id: 1,
        transactionId: 1,
        amount: 1,
        currency: 1,
        status: 1,
        validationStatus: 1,
        paidAt: 1,
        doctorEarnings: 1,
        platformFee: 1,
        appointment: {
          _id: "$appointment._id",
          bookingReference: "$appointment.bookingReference",
          patientName: "$appointment.patientName",
          appointmentDate: "$appointment.appointmentDate",
          startTime: "$appointment.startTime",
          status: "$appointment.status",
        },
      },
    },
  ]);
}

analyticsRouter.get(
  "/operator",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doctor = await getDoctor(req.user!.id);
    if (!doctor) {
      const earnings = emptyVerifiedEarnings();
      sendResponse({
        res,
        statusCode: 200,
        message: "Operator analytics retrieved successfully",
        data: {
          totalAppointments: 0,
          todayAppointments: 0,
          pendingAppointments: 0,
          confirmedAppointments: 0,
          completedAppointments: 0,
          totalRevenue: 0,
          averageRating: 0,
          reviewCount: 0,
          earnings,
          upcomingAppointments: [],
          recentAppointments: [],
          monthlyVolume: [],
        },
      });
      return;
    }
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const today = todayInDhaka();
    const now = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Dhaka",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date());

    const [summary, earnings, upcomingAppointments, recentAppointments, monthlyVolume] = await Promise.all([
      AppointmentModel.aggregate([
        { $match: { doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            todayAppointments: {
              $sum: { $cond: [{ $eq: ["$appointmentDate", today] }, 1, 0] },
            },
            pendingAppointments: {
              $sum: { $cond: [{ $eq: ["$status", "PENDING"] }, 1, 0] },
            },
            confirmedAppointments: {
              $sum: { $cond: [{ $eq: ["$status", "CONFIRMED"] }, 1, 0] },
            },
            completedAppointments: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
          },
        },
      ]),
      getVerifiedEarnings(doctorId),
      AppointmentModel.find({
        doctorId,
        paymentStatus: "PAID",
        status: { $in: ["PENDING", "CONFIRMED", "IN_PROGRESS"] },
        $or: [{ appointmentDate: { $gt: today } }, { appointmentDate: today, startTime: { $gte: now } }],
      })
        .sort({ appointmentDate: 1, startTime: 1 })
        .limit(8)
        .lean(),
      AppointmentModel.find({ doctorId }).sort({ updatedAt: -1 }).limit(8).lean(),
      AppointmentModel.aggregate([
        { $match: { doctorId } },
        {
          $group: {
            _id: { $substr: ["$appointmentDate", 0, 7] },
            appointments: { $sum: 1 },
          },
        },
        { $project: { _id: 0, month: "$_id", appointments: 1 } },
        { $sort: { month: 1 } },
      ]),
    ]);
    const [reviewStats] = await ReviewModel.aggregate([
      { $match: { doctorId, isHidden: { $ne: true } } },
      { $group: { _id: null, averageRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } },
    ]);

    sendResponse({
      res,
      statusCode: 200,
      message: "Operator analytics retrieved successfully",
      data: {
        totalAppointments: summary[0]?.totalAppointments ?? 0,
        todayAppointments: summary[0]?.todayAppointments ?? 0,
        pendingAppointments: summary[0]?.pendingAppointments ?? 0,
        confirmedAppointments: summary[0]?.confirmedAppointments ?? 0,
        completedAppointments: summary[0]?.completedAppointments ?? 0,
        totalRevenue: earnings.totalEarnings,
        averageRating: reviewStats?.averageRating ?? 0,
        reviewCount: reviewStats?.reviewCount ?? 0,
        earnings,
        upcomingAppointments,
        recentAppointments,
        monthlyVolume,
      },
    });
  }),
);

analyticsRouter.get(
  "/operator/earnings",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const from = typeof req.query.from === "string" ? req.query.from : "";
    const to = typeof req.query.to === "string" ? req.query.to : "";
    const status = typeof req.query.status === "string" ? req.query.status : "";
    if (from && !isValidDateString(from)) throw new ApiError(400, "Start date must use YYYY-MM-DD.");
    if (to && !isValidDateString(to)) throw new ApiError(400, "End date must use YYYY-MM-DD.");
    if (from && to && from > to) throw new ApiError(400, "Start date must not be after end date.");
    const allowedStatuses = ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"];
    if (status && status !== "ALL" && !allowedStatuses.includes(status)) {
      throw new ApiError(400, "Invalid payment status.");
    }
    const doctor = await getDoctor(req.user!.id);
    if (!doctor) {
      sendResponse({
        res,
        statusCode: 200,
        message: "Verified earnings retrieved successfully",
        data: { ...emptyVerifiedEarnings(), transactions: [] },
      });
      return;
    }
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const [summary, transactions] = await Promise.all([
      getVerifiedEarnings(doctorId),
      getRecentTransactions(doctorId, {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(status && status !== "ALL" ? { status: status as TransactionFilters["status"] } : {}),
      }),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Verified earnings retrieved successfully",
      data: { ...summary, transactions },
    });
  }),
);

analyticsRouter.get(
  "/operator/reviews",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const sort = typeof req.query.sort === "string" ? req.query.sort : "newest";
    if (!["newest", "rating-high", "rating-low"].includes(sort)) {
      throw new ApiError(400, "Invalid review sort option.");
    }
    const doctor = await getDoctor(req.user!.id);
    if (!doctor) {
      sendResponse({
        res,
        statusCode: 200,
        message: "Doctor reviews retrieved successfully",
        data: { reviews: [], averageRating: 0, reviewCount: 0, ratingDistribution: [] },
      });
      return;
    }
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const sortOrder: Record<string, 1 | -1> = { createdAt: -1 };
    if (sort === "rating-high") sortOrder.rating = -1;
    if (sort === "rating-low") sortOrder.rating = 1;
    const [reviews, stats] = await Promise.all([
      ReviewModel.find({ doctorId, isHidden: { $ne: true } }).sort(sortOrder).limit(100).lean(),
      ReviewModel.aggregate([
        { $match: { doctorId, isHidden: { $ne: true } } },
        { $group: { _id: null, averageRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } },
      ]),
    ]);
    const ratingDistribution = await ReviewModel.aggregate([
      { $match: { doctorId, isHidden: { $ne: true } } },
      { $group: { _id: "$rating", count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $project: { _id: 0, rating: "$_id", count: 1 } },
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Doctor reviews retrieved successfully",
      data: {
        reviews,
        averageRating: stats[0]?.averageRating ?? 0,
        reviewCount: stats[0]?.reviewCount ?? 0,
        ratingDistribution,
      },
    });
  }),
);

analyticsRouter.get(
  "/operator/notifications",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const [items, unreadCount] = await Promise.all([
      OperatorNotificationModel.find({ doctorUserId: req.user!.id }).sort({ createdAt: -1 }).limit(100).lean(),
      OperatorNotificationModel.countDocuments({ doctorUserId: req.user!.id, readAt: { $exists: false } }),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Doctor notifications retrieved successfully",
      data: { items, unreadCount },
    });
  }),
);

analyticsRouter.patch(
  "/operator/notifications/read-all",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const result = await OperatorNotificationModel.updateMany(
      { doctorUserId: req.user!.id, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    sendResponse({
      res,
      statusCode: 200,
      message: "Notifications marked as read",
      data: { updatedCount: result.modifiedCount },
    });
  }),
);

analyticsRouter.patch(
  "/operator/notifications/:id/read",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(404, "Notification not found.");
    const notification = await OperatorNotificationModel.findOneAndUpdate(
      { _id: req.params.id, doctorUserId: req.user!.id, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
      { new: true },
    );
    const data = notification ?? await OperatorNotificationModel.findOne({
      _id: req.params.id,
      doctorUserId: req.user!.id,
    }).lean();
    if (!data) throw new ApiError(404, "Notification not found.");
    sendResponse({ res, statusCode: 200, message: "Notification marked as read", data });
  }),
);
