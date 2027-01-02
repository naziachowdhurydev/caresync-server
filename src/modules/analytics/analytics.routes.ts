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
import { PaymentModel } from "../payments/payment.model.js";
import { ReviewModel } from "../reviews/review.model.js";
import { todayInDhaka } from "../../utils/dateTime.js";

export const analyticsRouter = Router();

analyticsRouter.use(authenticate, authorize("OPERATOR"), requireVerifiedOperator);

async function getDoctor(userId: string) {
  const doctor = await DoctorModel.findOne({ userId }).lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  return doctor;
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

async function getRecentTransactions(doctorId: mongoose.Types.ObjectId) {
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
    const doctor = await getDoctor(req.user!.id);
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const [summary, transactions] = await Promise.all([
      getVerifiedEarnings(doctorId),
      getRecentTransactions(doctorId),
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
    const doctor = await getDoctor(req.user!.id);
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const [reviews, stats] = await Promise.all([
      ReviewModel.find({ doctorId, isHidden: { $ne: true } }).sort({ createdAt: -1 }).limit(100).lean(),
      ReviewModel.aggregate([
        { $match: { doctorId, isHidden: { $ne: true } } },
        { $group: { _id: null, averageRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } },
      ]),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Doctor reviews retrieved successfully",
      data: { reviews, averageRating: stats[0]?.averageRating ?? 0, reviewCount: stats[0]?.reviewCount ?? 0 },
    });
  }),
);

analyticsRouter.get(
  "/operator/notifications",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doctor = await getDoctor(req.user!.id);
    const doctorId = new mongoose.Types.ObjectId(String(doctor._id));
    const [appointments, payments] = await Promise.all([
      AppointmentModel.find({ doctorId }).sort({ updatedAt: -1 }).limit(30).lean(),
      PaymentModel.find({ doctorId, status: { $in: ["PAID", "FAILED", "CANCELLED", "REFUNDED"] } })
        .sort({ updatedAt: -1 })
        .limit(30)
        .lean(),
    ]);
    const items = [
      ...appointments.map((appointment) => ({
        id: `appointment:${String(appointment._id)}`,
        type: "APPOINTMENT" as const,
        title: appointment.status === "CANCELLED" ? "Appointment cancelled" : "Appointment updated",
        message: `${appointment.patientName} · ${appointment.appointmentDate} ${appointment.startTime} · ${appointment.status}`,
        reference: appointment.bookingReference ?? String(appointment._id),
        createdAt: appointment.updatedAt,
      })),
      ...payments.map((payment) => ({
        id: `payment:${String(payment._id)}`,
        type: "PAYMENT" as const,
        title: `Payment ${payment.status.toLowerCase()}`,
        message: `${payment.transactionId} · BDT ${payment.amount}`,
        reference: payment.transactionId,
        createdAt: payment.updatedAt,
      })),
    ]
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
      .slice(0, 40);
    sendResponse({ res, statusCode: 200, message: "Doctor notifications retrieved successfully", data: items });
  }),
);
