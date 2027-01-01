import { Router, type Request } from "express";
import { Types } from "mongoose";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { ClinicModel } from "../clinics/clinic.model.js";
import { ContactMessageModel } from "../contact/contact.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { PaymentModel } from "../payments/payment.model.js";
import { ReviewModel } from "../reviews/review.model.js";
import { UserModel } from "../users/user.model.js";
import { AdminAuditModel } from "./admin-audit.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";

export const adminManagementRouter = Router();
adminManagementRouter.use(authenticate, authorize("ADMIN"));

interface Pagination {
  page: number;
  limit: number;
  skip: number;
}

interface MonthCounts {
  _id: string;
  count: number;
  completed?: number;
  cancelled?: number;
  revenue?: number;
}

interface AdminActor {
  id: string;
  email: string;
  name: string;
}

function queryString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getPagination(query: Request["query"]): Pagination {
  const pageValue = Number(queryString(query.page) || 1);
  const limitValue = Number(queryString(query.limit) || 20);
  if (!Number.isInteger(pageValue) || pageValue < 1) {
    throw new ApiError(400, "Page must be a positive integer.");
  }
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 100) {
    throw new ApiError(400, "Limit must be between 1 and 100.");
  }
  return { page: pageValue, limit: limitValue, skip: (pageValue - 1) * limitValue };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function requestBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "A JSON object is required.");
  }
  return value as Record<string, unknown>;
}

function requiredText(body: Record<string, unknown>, key: string, label: string, maxLength: number): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new ApiError(400, `${label} is required and must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalText(body: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const value = body[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new ApiError(400, `${key} must be a string of at most ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalWebUrl(value: string | undefined, label: string): string | undefined {
  if (!value) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError(400, `${label} must be an HTTP or HTTPS URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ApiError(400, `${label} must be an HTTP or HTTPS URL.`);
  }
  return value;
}

function rejectUnknownFields(body: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(body).find((key) => !allowed.includes(key));
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
}

function parseDate(value: unknown, label: string): string | undefined {
  const raw = queryString(value);
  if (!raw) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new ApiError(400, `${label} must use YYYY-MM-DD.`);
  }
  const date = new Date(`${raw}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new ApiError(400, `${label} is not a valid date.`);
  }
  return raw;
}

function getAnalyticsRange(query: Request["query"]): { from: Date; toExclusive: Date; fromDay: string; toDay: string } {
  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const fromDay = parseDate(query.from, "from") ?? defaultFrom.toISOString().slice(0, 10);
  const toDay = parseDate(query.to, "to") ?? now.toISOString().slice(0, 10);
  if (fromDay > toDay) throw new ApiError(400, "The from date must be before or equal to the to date.");

  const from = new Date(`${fromDay}T00:00:00.000Z`);
  const toStart = new Date(`${toDay}T00:00:00.000Z`);
  const monthSpan =
    (toStart.getUTCFullYear() - from.getUTCFullYear()) * 12 +
    toStart.getUTCMonth() -
    from.getUTCMonth();
  if (monthSpan > 24) throw new ApiError(400, "Date ranges cannot exceed 25 months.");

  return {
    from,
    toExclusive: new Date(toStart.getTime() + 24 * 60 * 60 * 1000),
    fromDay,
    toDay,
  };
}

function monthKeys(from: Date, toExclusive: Date): string[] {
  const months: string[] = [];
  const current = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (current < toExclusive) {
    months.push(`${current.getUTCFullYear()}-${String(current.getUTCMonth() + 1).padStart(2, "0")}`);
    current.setUTCMonth(current.getUTCMonth() + 1);
  }
  return months;
}

async function writeAudit(
  actor: AdminActor,
  action: string,
  entity: string,
  entityId: string,
  reason?: string,
): Promise<void> {
  await AdminAuditModel.create({
    adminId: actor.id,
    adminEmail: actor.email,
    action,
    entity,
    entityId,
    reason,
  });
}

adminManagementRouter.get(
  "/audit",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pagination = getPagination(req.query);
    const [entries, total] = await Promise.all([
      AdminAuditModel.find()
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      AdminAuditModel.countDocuments(),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Admin audit events retrieved successfully",
      data: entries,
      meta: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit),
      },
    });
  }),
);

adminManagementRouter.get(
  "/analytics",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const range = getAnalyticsRange(req.query);
    const appointmentFilter = {
      appointmentDate: { $gte: range.fromDay, $lte: range.toDay },
    };
    const createdAtFilter = { createdAt: { $gte: range.from, $lt: range.toExclusive } };
    const verifiedPaymentFilter = {
      status: "PAID",
      validationStatus: "VALID",
      paidAt: { $gte: range.from, $lt: range.toExclusive },
    } as const;
    const verifiedPaymentsAllTime = {
      status: "PAID",
      validationStatus: "VALID",
    } as const;

    const [
      totalUsers,
      totalPatients,
      totalOperators,
      totalDoctors,
      verifiedDoctors,
      pendingDoctorApplications,
      totalAppointments,
      pendingAppointments,
      completedAppointments,
      cancelledAppointments,
      successfulTransactions,
      allTimeRevenue,
      monthlyRevenueResult,
      appointmentMonths,
      revenueMonths,
      registrationMonths,
      appointmentsByDepartment,
      appointmentStatuses,
      recentRegistrations,
      newDoctorApplications,
      recentAppointments,
      recentSuccessfulPayments,
      recentCancellations,
    ] = await Promise.all([
      UserModel.countDocuments(),
      UserModel.countDocuments({ role: "USER" }),
      UserModel.countDocuments({ role: "OPERATOR" }),
      DoctorModel.countDocuments(),
      DoctorModel.countDocuments({ verificationStatus: "APPROVED" }),
      DoctorModel.countDocuments({ verificationStatus: "PENDING" }),
      AppointmentModel.countDocuments(),
      AppointmentModel.countDocuments({ status: { $in: ["PENDING", "PENDING_PAYMENT"] } }),
      AppointmentModel.countDocuments({ status: "COMPLETED" }),
      AppointmentModel.countDocuments({ status: "CANCELLED" }),
      PaymentModel.countDocuments(verifiedPaymentsAllTime),
      PaymentModel.aggregate([
        { $match: { status: "PAID", validationStatus: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      PaymentModel.aggregate([
        {
          $match: {
            status: "PAID",
            validationStatus: "VALID",
            paidAt: {
              $gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)),
              $lt: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)),
            },
          },
        },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      AppointmentModel.aggregate<MonthCounts>([
        { $match: appointmentFilter },
        {
          $group: {
            _id: { $substrBytes: ["$appointmentDate", 0, 7] },
            count: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
            cancelled: { $sum: { $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      PaymentModel.aggregate<MonthCounts>([
        { $match: verifiedPaymentFilter },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } },
            count: { $sum: 1 },
            revenue: { $sum: "$amount" },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      UserModel.aggregate<MonthCounts>([
        { $match: createdAtFilter },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      AppointmentModel.aggregate<{ _id: string; count: number }>([
        { $match: appointmentFilter },
        { $group: { _id: "$departmentName", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 },
      ]),
      AppointmentModel.aggregate<{ _id: string; count: number }>([
        { $match: appointmentFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      UserModel.find().sort({ createdAt: -1 }).select("name role image createdAt").limit(5).lean(),
      DoctorModel.find({ verificationStatus: "PENDING" })
        .sort({ createdAt: -1 })
        .select("name departmentName verificationStatus createdAt")
        .limit(5)
        .lean(),
      AppointmentModel.find()
        .sort({ createdAt: -1 })
        .select("bookingReference patientName doctorName appointmentDate startTime status createdAt")
        .limit(5)
        .lean(),
      PaymentModel.find(verifiedPaymentsAllTime)
        .sort({ paidAt: -1 })
        .select("transactionId amount currency paidAt")
        .limit(5)
        .lean(),
      AppointmentModel.find({ status: "CANCELLED" })
        .sort({ updatedAt: -1 })
        .select("bookingReference patientName doctorName appointmentDate startTime updatedAt")
        .limit(5)
        .lean(),
    ]);

    const months = monthKeys(range.from, range.toExclusive);
    const appointmentsByMonth = new Map(appointmentMonths.map((item) => [item._id, item]));
    const revenueByMonth = new Map(revenueMonths.map((item) => [item._id, item]));
    const registrationsByMonth = new Map(registrationMonths.map((item) => [item._id, item]));
    const [allTimeRevenueAggregate] = allTimeRevenue;
    const [currentMonthRevenueAggregate] = monthlyRevenueResult;

    sendResponse({
      res,
      statusCode: 200,
      message: "Admin analytics retrieved successfully",
      data: {
        range: { from: range.fromDay, to: range.toDay },
        summary: {
          totalUsers,
          totalPatients,
          totalOperators,
          totalDoctors,
          verifiedDoctors,
          pendingDoctorApplications,
          totalAppointments,
          pendingAppointments,
          completedAppointments,
          cancelledAppointments,
          totalPlatformRevenue: allTimeRevenueAggregate?.total ?? 0,
          monthlyRevenue: currentMonthRevenueAggregate?.total ?? 0,
          successfulTransactions,
        },
        charts: {
          monthlyAppointments: months.map((month) => ({
            month,
            appointments: appointmentsByMonth.get(month)?.count ?? 0,
            completed: appointmentsByMonth.get(month)?.completed ?? 0,
            cancelled: appointmentsByMonth.get(month)?.cancelled ?? 0,
            other: Math.max(
              0,
              (appointmentsByMonth.get(month)?.count ?? 0) -
                (appointmentsByMonth.get(month)?.completed ?? 0) -
                (appointmentsByMonth.get(month)?.cancelled ?? 0),
            ),
          })),
          monthlyRevenue: months.map((month) => ({
            month,
            revenue: revenueByMonth.get(month)?.revenue ?? 0,
            transactions: revenueByMonth.get(month)?.count ?? 0,
          })),
          registrationGrowth: months.map((month) => ({
            month,
            registrations: registrationsByMonth.get(month)?.count ?? 0,
          })),
          appointmentsByDepartment: appointmentsByDepartment.map((item) => ({
            department: item._id,
            appointments: item.count,
          })),
          appointmentStatusDistribution: appointmentStatuses.map((item) => ({
            status: item._id,
            appointments: item.count,
          })),
        },
        activity: {
          registrations: recentRegistrations,
          doctorApplications: newDoctorApplications,
          appointments: recentAppointments,
          successfulPayments: recentSuccessfulPayments,
          cancellations: recentCancellations,
        },
      },
    });
  }),
);

adminManagementRouter.get(
  "/clinics",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pagination = getPagination(req.query);
    const search = queryString(req.query.search);
    const filter = search ? { name: new RegExp(escapeRegex(search), "i") } : {};
    const [clinics, total] = await Promise.all([
      ClinicModel.find(filter).sort({ name: 1 }).skip(pagination.skip).limit(pagination.limit).lean(),
      ClinicModel.countDocuments(filter),
    ]);
    const clinicNames = clinics.map((clinic) => clinic.name);
    const doctors = clinicNames.length
      ? await DoctorModel.find({ clinicAffiliation: { $in: clinicNames } })
          .select("name email clinicAffiliation verificationStatus")
          .lean()
      : [];
    const data = clinics.map((clinic) => ({
      ...clinic,
      doctors: doctors.filter((doctor) => doctor.clinicAffiliation === clinic.name),
    }));
    sendResponse({
      res,
      statusCode: 200,
      message: "Clinics retrieved successfully",
      data,
      meta: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit),
      },
    });
  }),
);

adminManagementRouter.post(
  "/clinics",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = requestBody(req.body);
    rejectUnknownFields(body, ["name", "address", "city", "phone", "email", "description", "imageUrl", "isActive"]);
    const name = requiredText(body, "name", "Clinic name", 160);
    const address = requiredText(body, "address", "Address", 500);
    const city = requiredText(body, "city", "City", 100);
    if (await ClinicModel.exists({ name: new RegExp(`^${escapeRegex(name)}$`, "i") })) {
      throw new ApiError(409, "A clinic with this name already exists.");
    }
    const phone = optionalText(body, "phone", 40);
    const email = optionalText(body, "email", 254);
    const description = optionalText(body, "description", 2000);
    const imageUrl = optionalWebUrl(optionalText(body, "imageUrl", 2000), "Image URL");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiError(400, "Enter a valid clinic email.");
    }
    const clinic = await ClinicModel.create({
      name,
      address,
      city,
      ...(phone !== undefined ? { phone } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      isActive: body.isActive === false ? false : true,
    });
    await writeAudit(
      { id: req.user!.id, email: req.user!.email, name: req.user!.name },
      "CREATE",
      "clinic",
      String(clinic._id),
    );
    sendResponse({ res, statusCode: 201, message: "Clinic created successfully", data: clinic });
  }),
);

adminManagementRouter.patch(
  "/clinics/:id",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid clinic ID.");
    const body = requestBody(req.body);
    rejectUnknownFields(body, ["name", "address", "city", "phone", "email", "description", "imageUrl", "isActive"]);
    const update: Record<string, unknown> = {};
    for (const key of ["name", "address", "city"] as const) {
      const value = optionalText(body, key, key === "address" ? 500 : key === "city" ? 100 : 160);
      if (value !== undefined) {
        if (!value) throw new ApiError(400, `${key} cannot be empty.`);
        update[key] = value;
      }
    }
    for (const key of ["phone", "email", "description", "imageUrl"] as const) {
      const maxLength = key === "phone" ? 40 : key === "email" ? 254 : 2000;
      const value = optionalText(body, key, maxLength);
      if (value !== undefined) update[key] = value;
    }
    if (typeof update.imageUrl === "string") {
      update.imageUrl = optionalWebUrl(update.imageUrl, "Image URL") ?? "";
    }
    if (typeof update.email === "string" && update.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(update.email)) {
      throw new ApiError(400, "Enter a valid clinic email.");
    }
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") throw new ApiError(400, "isActive must be a boolean.");
      update.isActive = body.isActive;
    }
    if (!Object.keys(update).length) throw new ApiError(400, "No clinic fields were provided.");
    if (typeof update.name === "string") {
      const current = await ClinicModel.findById(req.params.id).select("name").lean();
      if (!current) throw new ApiError(404, "Clinic not found.");
      if (
        current.name !== update.name &&
        (await DoctorModel.exists({ clinicAffiliation: current.name }))
      ) {
        throw new ApiError(409, "Clinic name cannot change while doctors are affiliated with it.");
      }
    }
    if (
      typeof update.name === "string" &&
      (await ClinicModel.exists({
        _id: { $ne: req.params.id },
        name: new RegExp(`^${escapeRegex(update.name)}$`, "i"),
      }))
    ) {
      throw new ApiError(409, "A clinic with this name already exists.");
    }
    const clinic = await ClinicModel.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true }).lean();
    if (!clinic) throw new ApiError(404, "Clinic not found.");
    await writeAudit(
      { id: req.user!.id, email: req.user!.email, name: req.user!.name },
      "UPDATE",
      "clinic",
      req.params.id,
    );
    sendResponse({ res, statusCode: 200, message: "Clinic updated successfully", data: clinic });
  }),
);

adminManagementRouter.delete(
  "/clinics/:id",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid clinic ID.");
    const clinic = await ClinicModel.findById(req.params.id).lean();
    if (!clinic) throw new ApiError(404, "Clinic not found.");
    if (await DoctorModel.exists({ clinicAffiliation: clinic.name })) {
      throw new ApiError(409, "Clinic is assigned to doctors and cannot be deleted.");
    }
    await ClinicModel.deleteOne({ _id: clinic._id });
    await writeAudit(
      { id: req.user!.id, email: req.user!.email, name: req.user!.name },
      "DELETE",
      "clinic",
      req.params.id,
    );
    sendResponse({ res, statusCode: 200, message: "Clinic deleted successfully" });
  }),
);

adminManagementRouter.get(
  "/reviews",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pagination = getPagination(req.query);
    const search = queryString(req.query.search);
    const rating = queryString(req.query.rating);
    const visibility = queryString(req.query.visibility);
    const filter: Record<string, unknown> = {};
    if (rating && rating !== "ALL") {
      const ratingNumber = Number(rating);
      if (!Number.isInteger(ratingNumber) || ratingNumber < 1 || ratingNumber > 5) {
        throw new ApiError(400, "Rating must be between 1 and 5.");
      }
      filter.rating = ratingNumber;
    }
    if (visibility === "HIDDEN") filter.isHidden = true;
    else if (visibility === "VISIBLE") filter.isHidden = { $ne: true };
    else if (visibility && visibility !== "ALL") throw new ApiError(400, "Invalid review visibility filter.");
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ comment: regex }, { patientName: regex }];
    }
    const [reviews, total] = await Promise.all([
      ReviewModel.find(filter).sort({ createdAt: -1 }).skip(pagination.skip).limit(pagination.limit).lean(),
      ReviewModel.countDocuments(filter),
    ]);
    const doctorIds = [...new Set(reviews.map((review) => String(review.doctorId)))];
    const doctors = doctorIds.length
      ? await DoctorModel.find({ _id: { $in: doctorIds } }).select("name email").lean()
      : [];
    const doctorNames = new Map(doctors.map((doctor) => [String(doctor._id), doctor.name]));
    sendResponse({
      res,
      statusCode: 200,
      message: "Reviews retrieved successfully",
      data: reviews.map((review) => ({
        ...review,
        doctorName: doctorNames.get(String(review.doctorId)) ?? "Doctor",
      })),
      meta: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit),
      },
    });
  }),
);

adminManagementRouter.patch(
  "/reviews/:id/moderation",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid review ID.");
    const body = requestBody(req.body);
    rejectUnknownFields(body, ["action", "reason"]);
    if (body.action !== "HIDDEN" && body.action !== "RESTORED") {
      throw new ApiError(400, "Moderation action must be HIDDEN or RESTORED.");
    }
    const reason = optionalText(body, "reason", 500);
    const review = await ReviewModel.findByIdAndUpdate(
      req.params.id,
      {
        $set: { isHidden: body.action === "HIDDEN" },
        $push: {
          moderationHistory: {
            action: body.action,
            adminId: req.user!.id,
            adminName: req.user!.name,
            ...(reason ? { reason } : {}),
            createdAt: new Date(),
          },
        },
      },
      { new: true, runValidators: true },
    );
    if (!review) throw new ApiError(404, "Review not found.");
    const [stats] = await ReviewModel.aggregate([
      { $match: { doctorId: review.doctorId, isHidden: { $ne: true } } },
      { $group: { _id: "$doctorId", average: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);
    await DoctorModel.findByIdAndUpdate(review.doctorId, {
      $set: { ratingAverage: Number((stats?.average ?? 0).toFixed(2)), ratingCount: stats?.count ?? 0 },
    });
    await writeAudit(
      { id: req.user!.id, email: req.user!.email, name: req.user!.name },
      body.action,
      "review",
      req.params.id,
      reason,
    );
    sendResponse({ res, statusCode: 200, message: "Review moderation saved", data: review });
  }),
);

adminManagementRouter.get(
  "/messages",
  asyncHandler(async (req, res) => {
    const pagination = getPagination(req.query);
    const search = queryString(req.query.search);
    const status = queryString(req.query.status);
    const filter: Record<string, unknown> = {};
    if (status && status !== "ALL") {
      if (!["UNREAD", "READ", "RESOLVED"].includes(status)) {
        throw new ApiError(400, "Invalid message status.");
      }
      filter.status = status === "UNREAD" ? { $in: ["UNREAD", null] } : status;
    }
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: regex }, { email: regex }, { subject: regex }];
    }
    const [messages, total] = await Promise.all([
      ContactMessageModel.find(filter).sort({ createdAt: -1 }).skip(pagination.skip).limit(pagination.limit).lean(),
      ContactMessageModel.countDocuments(filter),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Contact messages retrieved successfully",
      data: messages,
      meta: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.ceil(total / pagination.limit),
      },
    });
  }),
);

adminManagementRouter.patch(
  "/messages/:id/status",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid message ID.");
    const body = requestBody(req.body);
    rejectUnknownFields(body, ["status"]);
    if (!["UNREAD", "READ", "RESOLVED"].includes(String(body.status))) {
      throw new ApiError(400, "Status must be UNREAD, READ, or RESOLVED.");
    }
    const status = body.status as "UNREAD" | "READ" | "RESOLVED";
    const now = new Date();
    const message = await ContactMessageModel.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status,
          ...(status === "UNREAD" ? { readAt: null, resolvedAt: null } : {}),
          ...(status === "READ" ? { readAt: now, resolvedAt: null } : {}),
          ...(status === "RESOLVED" ? { readAt: now, resolvedAt: now } : {}),
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!message) throw new ApiError(404, "Contact message not found.");
    await writeAudit(
      { id: req.user!.id, email: req.user!.email, name: req.user!.name },
      `MARK_${status}`,
      "contact_message",
      req.params.id,
    );
    sendResponse({ res, statusCode: 200, message: "Contact message status updated", data: message });
  }),
);
