import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { UserModel } from "../users/user.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { PaymentModel } from "../payments/payment.model.js";
import { ApiError } from "../../utils/ApiError.js";
import { DepartmentModel } from "../departments/department.model.js";
import { Types } from "mongoose";
import { AdminAuditModel } from "./admin-audit.model.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import type { ApiMeta } from "../../types/index.js";

export const adminRouter = Router();
adminRouter.use(authenticate, authorize("ADMIN"));

function queryValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getListOptions(query: AuthenticatedRequest["query"]): {
  page: number;
  limit: number;
  skip: number;
} {
  const page = Number(queryValue(query.page) || 1);
  const limit = Number(queryValue(query.limit) || 20);
  if (!Number.isInteger(page) || page < 1) throw new ApiError(400, "Page must be a positive integer.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, "Limit must be between 1 and 100.");
  }
  return { page, limit, skip: (page - 1) * limit };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function paginationMeta(page: number, limit: number, total: number): ApiMeta {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

function requestObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "A JSON object is required.");
  }
  return value as Record<string, unknown>;
}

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
  asyncHandler(async (req, res) => {
    const pagination = getListOptions(req.query);
    const role = queryValue(req.query.role);
    const status = queryValue(req.query.status);
    const search = queryValue(req.query.search);
    if (role && role !== "ALL" && !["USER", "OPERATOR", "ADMIN"].includes(role)) {
      throw new ApiError(400, "Invalid role filter.");
    }
    if (status && status !== "ALL" && !["ACTIVE", "SUSPENDED"].includes(status)) {
      throw new ApiError(400, "Invalid status filter.");
    }
    const filter: Record<string, unknown> = {};
    if (role && role !== "ALL") filter.role = role;
    if (status && status !== "ALL") filter.status = status;
    if (search) {
      const expression = new RegExp(escapeRegex(search.slice(0, 120)), "i");
      filter.$or = [{ name: expression }, { email: expression }];
    }
    const [users, total] = await Promise.all([
      UserModel.find(filter)
        .select("name email role status createdAt")
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      UserModel.countDocuments(filter),
    ]);
    const userIds = users.map((user) => String(user._id));
    const doctorProfiles =
      role === "OPERATOR" && userIds.length
        ? await DoctorModel.find({ userId: { $in: userIds } })
            .select("userId departmentName clinicAffiliation verificationStatus")
            .lean()
        : [];
    const doctorIds = doctorProfiles.map((doctor) => doctor._id);
    const appointmentStats =
      doctorIds.length
        ? await AppointmentModel.aggregate<{
            _id: string;
            appointmentCount: number;
            completedAppointments: number;
          }>([
            { $match: { doctorUserId: { $in: userIds } } },
            {
              $group: {
                _id: "$doctorUserId",
                appointmentCount: { $sum: 1 },
                completedAppointments: {
                  $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
                },
              },
            },
          ])
        : [];
    const earnings =
      doctorIds.length
        ? await PaymentModel.aggregate<{ _id: Types.ObjectId; verifiedEarnings: number }>([
            {
              $match: {
                doctorId: { $in: doctorIds },
                status: "PAID",
                validationStatus: "VALID",
              },
            },
            { $group: { _id: "$doctorId", verifiedEarnings: { $sum: "$amount" } } },
          ])
        : [];
    const doctorByUserId = new Map(doctorProfiles.map((doctor) => [doctor.userId, doctor]));
    const appointmentsByUserId = new Map(appointmentStats.map((item) => [item._id, item]));
    const earningsByDoctorId = new Map(earnings.map((item) => [String(item._id), item.verifiedEarnings]));
    const data = users.map((user) => ({
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role ?? "USER",
      status: user.status ?? "ACTIVE",
      createdAt: user.createdAt,
      ...(role === "OPERATOR"
        ? (() => {
            const doctor = doctorByUserId.get(String(user._id));
            const appointments = appointmentsByUserId.get(String(user._id));
            return doctor
              ? {
                  doctorProfile: {
                    departmentName: doctor.departmentName,
                    clinicAffiliation: doctor.clinicAffiliation,
                    verificationStatus: doctor.verificationStatus,
                    appointmentCount: appointments?.appointmentCount ?? 0,
                    completedAppointments: appointments?.completedAppointments ?? 0,
                    verifiedEarnings: earningsByDoctorId.get(String(doctor._id)) ?? 0,
                  },
                }
              : {};
          })()
        : {}),
    }));
    sendResponse({
      res,
      statusCode: 200,
      message: "Users retrieved successfully",
      data,
      meta: paginationMeta(pagination.page, pagination.limit, total),
    });
  }),
);

adminRouter.patch(
  "/users/:id",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid user ID.");
    const body = requestObject(req.body);
    const unknown = Object.keys(body).find((key) => key !== "role" && key !== "status");
    if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
    const role = typeof body.role === "string" ? body.role : undefined;
    const status = typeof body.status === "string" ? body.status : undefined;
    if (role !== undefined && !["USER", "OPERATOR", "ADMIN"].includes(role)) {
      throw new ApiError(400, "Invalid role.");
    }
    if (status !== undefined && !["ACTIVE", "SUSPENDED"].includes(status)) {
      throw new ApiError(400, "Invalid status.");
    }
    const update: Record<string, string> = {};
    if (role !== undefined) update.role = role;
    if (status !== undefined) update.status = status;
    if (!Object.keys(update).length) throw new ApiError(400, "No user fields were provided.");
    const user = await UserModel.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true }).lean();
    if (!user) throw new ApiError(404, "User not found.");
    await AdminAuditModel.create({
      adminId: req.user!.id,
      adminEmail: req.user!.email,
      action: "UPDATE",
      entity: "user",
      entityId: req.params.id,
    });
    sendResponse({
      res,
      statusCode: 200,
      message: "User updated successfully",
      data: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        image: user.image,
        role: user.role,
        status: user.status,
        createdAt: user.createdAt,
      },
    });
  }),
);

adminRouter.get(
  "/users/:id/appointments",
  asyncHandler(async (req, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid user ID.");
    const pagination = getListOptions(req.query);
    const filter = { patientId: req.params.id };
    const [appointments, total] = await Promise.all([
      AppointmentModel.find(filter)
        .select("doctorName departmentName appointmentDate startTime endTime consultationMode status paymentStatus totalAmount bookingReference createdAt")
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      AppointmentModel.countDocuments(filter),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Patient appointment history retrieved successfully",
      data: appointments,
      meta: paginationMeta(pagination.page, pagination.limit, total),
    });
  }),
);

adminRouter.get(
  "/doctors",
  asyncHandler(async (req, res) => {
    const pagination = getListOptions(req.query);
    const search = queryValue(req.query.search);
    const status = queryValue(req.query.status);
    const department = queryValue(req.query.departmentId);
    if (status && status !== "ALL" && !["PENDING", "APPROVED", "REJECTED", "SUSPENDED"].includes(status)) {
      throw new ApiError(400, "Invalid verification status.");
    }
    if (department && !Types.ObjectId.isValid(department)) {
      throw new ApiError(400, "Invalid department ID.");
    }
    const filter: Record<string, unknown> = {};
    if (status && status !== "ALL") filter.verificationStatus = status;
    if (department) filter.departmentId = new Types.ObjectId(department);
    if (search) {
      const expression = new RegExp(escapeRegex(search.slice(0, 120)), "i");
      filter.$or = [{ name: expression }, { email: expression }, { medicalLicenseNumber: expression }];
    }
    const [data, total] = await Promise.all([
      DoctorModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      DoctorModel.countDocuments(filter),
    ]);
    sendResponse({
      res,
      statusCode: 200,
      message: "Doctors retrieved successfully",
      data,
      meta: paginationMeta(pagination.page, pagination.limit, total),
    });
  }),
);

interface AdminDoctorPayload {
  name?: string;
  email?: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
  departmentId?: string;
  specialties?: string[];
  qualifications?: string[];
  experienceYears?: number;
  medicalLicenseNumber?: string;
  consultationFee?: number;
  clinicAffiliation?: string;
  location?: string;
  consultationModes?: Array<"ONLINE" | "IN_PERSON">;
  bio?: string;
  image?: string;
  isFeatured?: boolean;
}

function parseDoctorPayload(value: unknown): AdminDoctorPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "A doctor profile object is required.");
  }
  const body = value as Record<string, unknown>;
  const allowedFields = [
    "name", "email", "gender", "departmentId", "specialties", "qualifications", "experienceYears",
    "medicalLicenseNumber", "consultationFee", "clinicAffiliation", "location",
    "consultationModes", "bio", "image", "isFeatured",
  ];
  const unknown = Object.keys(body).find((key) => !allowedFields.includes(key));
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);

  const textLimits: ReadonlyArray<readonly [string, number]> = [
    ["name", 160],
    ["email", 254],
    ["departmentId", 64],
    ["medicalLicenseNumber", 160],
    ["clinicAffiliation", 160],
    ["location", 200],
    ["bio", 2000],
    ["image", 2000],
  ];
  for (const [field, maxLength] of textLimits) {
    const fieldValue = body[field];
    if (fieldValue !== undefined && (typeof fieldValue !== "string" || fieldValue.length > maxLength)) {
      throw new ApiError(400, `${field} must be a string of at most ${maxLength} characters.`);
    }
    if ((field === "name" || field === "email") && typeof fieldValue === "string" && !fieldValue.trim()) {
      throw new ApiError(400, `${field} cannot be empty.`);
    }
  }
  if (typeof body.email === "string" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())) {
    throw new ApiError(400, "Enter a valid doctor email.");
  }
  if (body.gender !== undefined && body.gender !== "MALE" && body.gender !== "FEMALE" && body.gender !== "OTHER") {
    throw new ApiError(400, "Gender must be MALE, FEMALE, or OTHER.");
  }
  for (const field of ["specialties", "qualifications"] as const) {
    const fieldValue = body[field];
    if (
      fieldValue !== undefined &&
      (!Array.isArray(fieldValue) ||
        fieldValue.length > 50 ||
        !fieldValue.every((item: unknown) => typeof item === "string" && item.length <= 120))
    ) {
      throw new ApiError(400, `${field} must be an array of up to 50 strings.`);
    }
  }
  for (const field of ["experienceYears", "consultationFee"] as const) {
    const fieldValue = body[field];
    if (
      fieldValue !== undefined &&
      (typeof fieldValue !== "number" ||
        !Number.isFinite(fieldValue) ||
        fieldValue < 0 ||
        (field === "experienceYears" && !Number.isInteger(fieldValue)))
    ) {
      throw new ApiError(400, `${field} must be a valid non-negative number.`);
    }
  }
  if (body.consultationModes !== undefined) {
    if (
      !Array.isArray(body.consultationModes) ||
      body.consultationModes.length === 0 ||
      !body.consultationModes.every((mode: unknown) => mode === "ONLINE" || mode === "IN_PERSON")
    ) {
      throw new ApiError(400, "Consultation modes must contain ONLINE or IN_PERSON.");
    }
  }
  if (body.isFeatured !== undefined && typeof body.isFeatured !== "boolean") {
    throw new ApiError(400, "isFeatured must be a boolean.");
  }
  return body as AdminDoctorPayload;
}

adminRouter.post(
  "/doctors",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = parseDoctorPayload(req.body);
    if (!body.name?.trim() || !body.email?.trim() || !body.departmentId || !body.gender) {
      throw new ApiError(400, "Name, email, gender and department are required.");
    }
    if (!Types.ObjectId.isValid(body.departmentId)) {
      throw new ApiError(400, "Invalid department.");
    }
    const department = await DepartmentModel.findById(body.departmentId).lean();
    if (!department) throw new ApiError(404, "Department not found.");
    const duplicate = await DoctorModel.exists({ email: body.email.trim().toLowerCase() });
    if (duplicate) throw new ApiError(409, "A doctor profile with this email already exists.");
    const doctor = await DoctorModel.create({
      userId: `admin-${new Types.ObjectId().toString()}`,
      name: body.name.trim(),
      email: body.email.trim().toLowerCase(),
      gender: body.gender,
      departmentId: department._id,
      departmentName: department.name,
      specialties: body.specialties ?? [],
      qualifications: body.qualifications ?? [],
      experienceYears: Number(body.experienceYears ?? 0),
      medicalLicenseNumber: body.medicalLicenseNumber?.trim() ?? "",
      consultationFee: Number(body.consultationFee ?? 0),
      clinicAffiliation: body.clinicAffiliation?.trim(),
      location: body.location?.trim() ?? "",
      consultationModes: body.consultationModes?.length ? body.consultationModes : ["ONLINE"],
      bio: body.bio?.trim(),
      image: body.image?.trim(),
      ratingAverage: 0,
      ratingCount: 0,
      verificationStatus: "PENDING",
      isFeatured: Boolean(body.isFeatured),
    });
    await AdminAuditModel.create({
      adminId: req.user!.id,
      adminEmail: req.user!.email,
      action: "CREATE",
      entity: "doctor",
      entityId: String(doctor._id),
    });
    sendResponse({ res, statusCode: 201, message: "Doctor created successfully", data: doctor });
  }),
);

adminRouter.patch(
  "/doctors/:id",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid doctor ID.");
    const body = parseDoctorPayload(req.body);
    if (!Object.keys(body).length) throw new ApiError(400, "No doctor fields were provided.");
    const update: Record<string, unknown> = {};
    if (body.name !== undefined) update.name = body.name.trim();
    if (body.email !== undefined) update.email = body.email.trim().toLowerCase();
    if (body.gender !== undefined) update.gender = body.gender;
    if (body.specialties !== undefined) update.specialties = body.specialties;
    if (body.qualifications !== undefined) update.qualifications = body.qualifications;
    if (body.experienceYears !== undefined) update.experienceYears = Number(body.experienceYears);
    if (body.medicalLicenseNumber !== undefined) update.medicalLicenseNumber = body.medicalLicenseNumber.trim();
    if (body.consultationFee !== undefined) update.consultationFee = Number(body.consultationFee);
    if (body.clinicAffiliation !== undefined) update.clinicAffiliation = body.clinicAffiliation.trim();
    if (body.location !== undefined) update.location = body.location.trim();
    if (body.consultationModes !== undefined) update.consultationModes = body.consultationModes;
    if (body.bio !== undefined) update.bio = body.bio.trim();
    if (body.image !== undefined) update.image = body.image.trim();
    if (body.isFeatured !== undefined) update.isFeatured = body.isFeatured;
    if (body.departmentId) {
      if (!Types.ObjectId.isValid(body.departmentId)) throw new ApiError(400, "Invalid department.");
      const department = await DepartmentModel.findById(body.departmentId).lean();
      if (!department) throw new ApiError(404, "Department not found.");
      update.departmentId = department._id;
      update.departmentName = department.name;
    }
    const doctor = await DoctorModel.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true }).lean();
    if (!doctor) throw new ApiError(404, "Doctor not found.");
    await AdminAuditModel.create({
      adminId: req.user!.id,
      adminEmail: req.user!.email,
      action: "UPDATE",
      entity: "doctor",
      entityId: req.params.id,
    });
    sendResponse({ res, statusCode: 200, message: "Doctor updated successfully", data: doctor });
  }),
);

adminRouter.patch(
  "/doctors/:id/verification",
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw new ApiError(400, "Invalid doctor ID.");
    const body = requestObject(req.body);
    const unknown = Object.keys(body).find((key) => key !== "status" && key !== "reason");
    if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
    const status = typeof body.status === "string" ? body.status : "";
    if (body.reason !== undefined && typeof body.reason !== "string") {
      throw new ApiError(400, "Reason must be a string.");
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!["PENDING", "APPROVED", "REJECTED", "SUSPENDED"].includes(status)) {
      throw new ApiError(400, "Invalid verification status.");
    }
    if (status === "REJECTED" && !reason) throw new ApiError(400, "A rejection reason is required.");
    if (reason.length > 500) throw new ApiError(400, "Reason must be 500 characters or less.");
    const doctor = await DoctorModel.findByIdAndUpdate(
      req.params.id,
      { verificationStatus: status },
      { new: true, runValidators: true },
    ).lean();
    if (!doctor) throw new ApiError(404, "Doctor not found.");
    await AdminAuditModel.create({
      adminId: req.user!.id,
      adminEmail: req.user!.email,
      action: status,
      entity: "doctor",
      entityId: req.params.id,
      ...(reason ? { reason } : {}),
    });
    sendResponse({ res, statusCode: 200, message: "Doctor verification updated successfully", data: doctor });
  }),
);

adminRouter.get(
  "/transactions",
  asyncHandler(async (req, res) => {
    const pagination = getListOptions(req.query);
    const status = queryValue(req.query.status);
    const search = queryValue(req.query.search);
    const fromText = queryValue(req.query.from);
    const toText = queryValue(req.query.to);
    const filter: Record<string, unknown> = {};
    if (status && status !== "ALL") {
      if (!["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"].includes(status)) {
        throw new ApiError(400, "Invalid payment status.");
      }
      filter.status = status;
    }
    if (fromText || toText) {
      const validDate = (value: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
      };
      if ((fromText && !validDate(fromText)) || (toText && !validDate(toText))) {
        throw new ApiError(400, "Date filters must use YYYY-MM-DD.");
      }
      const fromDate = fromText ? new Date(`${fromText}T00:00:00.000Z`) : undefined;
      const toDate = toText ? new Date(`${toText}T00:00:00.000Z`) : undefined;
      if (fromDate && toDate && fromDate > toDate) throw new ApiError(400, "Invalid date range.");
      filter.createdAt = {
        ...(fromDate ? { $gte: fromDate } : {}),
        ...(toDate ? { $lt: new Date(toDate.getTime() + 24 * 60 * 60 * 1000) } : {}),
      };
    }
    if (search) {
      const expression = new RegExp(escapeRegex(search.slice(0, 120)), "i");
      const [matchingAppointments, matchingUsers, matchingDoctors] = await Promise.all([
        AppointmentModel.find({ bookingReference: expression }).select("_id").lean(),
        UserModel.find({ $or: [{ name: expression }, { email: expression }] }).select("_id").lean(),
        DoctorModel.find({ $or: [{ name: expression }, { email: expression }] }).select("_id").lean(),
      ]);
      const alternatives: Record<string, unknown>[] = [{ transactionId: expression }];
      if (matchingAppointments.length) {
        alternatives.push({ appointmentId: { $in: matchingAppointments.map((appointment) => appointment._id) } });
      }
      if (matchingUsers.length) {
        alternatives.push({ patientId: { $in: matchingUsers.map((user) => String(user._id)) } });
      }
      if (matchingDoctors.length) {
        alternatives.push({ doctorId: { $in: matchingDoctors.map((doctor) => doctor._id) } });
      }
      filter.$or = alternatives;
    }
    const [data, total] = await Promise.all([
      PaymentModel.find(filter)
      .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .select("-gatewaySessionKey -gatewayResponse -gatewayUrl -initiationLeaseUntil")
        .lean(),
      PaymentModel.countDocuments(filter),
    ]);
    const appointments = data.length
      ? await AppointmentModel.find({ _id: { $in: data.map((payment) => payment.appointmentId) } })
          .select("bookingReference patientName doctorName")
          .lean()
      : [];
    const appointmentsById = new Map(
      appointments.map((appointment) => [String(appointment._id), appointment]),
    );
    sendResponse({
      res,
      statusCode: 200,
      message: "Transactions retrieved successfully",
      data: data.map((payment) => ({
        ...payment,
        appointmentReference: appointmentsById.get(String(payment.appointmentId))?.bookingReference ?? "—",
        patientName: appointmentsById.get(String(payment.appointmentId))?.patientName ?? "—",
        doctorName: appointmentsById.get(String(payment.appointmentId))?.doctorName ?? "—",
      })),
      meta: paginationMeta(pagination.page, pagination.limit, total),
    });
  }),
);
