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
    const users = await UserModel.find().sort({ createdAt: -1 }).lean();
    const data = users.map((user) => ({
      ...user,
      id: String(user._id),
      role: user.role ?? "USER",
      status: user.status ?? "ACTIVE",
    }));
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

interface AdminDoctorPayload {
  name?: string;
  email?: string;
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
  verificationStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
  isFeatured?: boolean;
}

adminRouter.post(
  "/doctors",
  asyncHandler(async (req, res) => {
    const body = req.body as AdminDoctorPayload;
    if (!body.name?.trim() || !body.email?.trim() || !body.departmentId) {
      throw new ApiError(400, "Name, email and department are required.");
    }
    if (!Types.ObjectId.isValid(body.departmentId)) {
      throw new ApiError(400, "Invalid department.");
    }
    const department = await DepartmentModel.findById(body.departmentId).lean();
    if (!department) throw new ApiError(404, "Department not found.");
    const doctor = await DoctorModel.create({
      userId: `admin-${new Types.ObjectId().toString()}`,
      name: body.name.trim(),
      email: body.email.trim().toLowerCase(),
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
      verificationStatus: body.verificationStatus ?? "PENDING",
      isFeatured: Boolean(body.isFeatured),
    });
    sendResponse({ res, statusCode: 201, message: "Doctor created successfully", data: doctor });
  }),
);

adminRouter.patch(
  "/doctors/:id",
  asyncHandler(async (req, res) => {
    const body = req.body as AdminDoctorPayload;
    const update: Record<string, unknown> = {};
    if (body.name !== undefined) update.name = body.name.trim();
    if (body.email !== undefined) update.email = body.email.trim().toLowerCase();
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
    if (body.verificationStatus !== undefined) update.verificationStatus = body.verificationStatus;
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
    sendResponse({ res, statusCode: 200, message: "Doctor updated successfully", data: doctor });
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
    const data = await PaymentModel.find()
      .sort({ createdAt: -1 })
      .select("-gatewaySessionKey -gatewayResponse")
      .lean();
    sendResponse({ res, statusCode: 200, message: "Transactions retrieved successfully", data });
  }),
);
