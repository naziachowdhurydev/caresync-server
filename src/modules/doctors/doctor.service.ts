import { FilterQuery, SortOrder, Types } from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { DoctorDocument, DoctorModel } from "./doctor.model.js";
import { DepartmentModel } from "../departments/department.model.js";

export interface DoctorQuery {
  search?: string;
  department?: string;
  location?: string;
  minFee?: string;
  maxFee?: string;
  minRating?: string;
  sortBy?: string;
  sortOrder?: string;
  page?: string;
  limit?: string;
}

export async function listDoctors(query: DoctorQuery) {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit ?? 10) || 10));
  const skip = (page - 1) * limit;

  const filter: FilterQuery<DoctorDocument> = {
    verificationStatus: "APPROVED",
  };

  if (query.search) {
    const regex = new RegExp(query.search.trim(), "i");
    filter.$or = [
      { name: regex },
      { departmentName: regex },
      { location: regex },
      { specialties: regex },
    ];
  }

  if (query.department) {
    const dept = query.department.trim();
    const isObjectId = /^[a-f0-9]{24}$/i.test(dept);
    const byDept = isObjectId
      ? await DepartmentModel.findById(dept).lean()
      : await DepartmentModel.findOne({ slug: dept.toLowerCase() }).lean();
    if (byDept) {
      filter.departmentId = byDept._id;
    } else {
      filter.departmentName = new RegExp(dept, "i");
    }
  }

  if (query.location) {
    filter.location = new RegExp(query.location.trim(), "i");
  }

  const minFee = query.minFee !== undefined ? Number(query.minFee) : undefined;
  const maxFee = query.maxFee !== undefined ? Number(query.maxFee) : undefined;
  if (minFee !== undefined || maxFee !== undefined) {
    filter.consultationFee = {
      ...(minFee !== undefined && !Number.isNaN(minFee) ? { $gte: minFee } : {}),
      ...(maxFee !== undefined && !Number.isNaN(maxFee) ? { $lte: maxFee } : {}),
    };
  }

  const minRating = query.minRating !== undefined ? Number(query.minRating) : undefined;
  if (minRating !== undefined && !Number.isNaN(minRating)) {
    filter.ratingAverage = { $gte: minRating };
  }

  const sortFieldMap: Record<string, string> = {
    rating: "ratingAverage",
    fee: "consultationFee",
    experience: "experienceYears",
    createdAt: "createdAt",
    name: "name",
  };
  const sortField = sortFieldMap[query.sortBy ?? ""] ?? "ratingAverage";
  const sortOrder: SortOrder = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, SortOrder> = { [sortField]: sortOrder, _id: -1 };

  const [data, total] = await Promise.all([
    DoctorModel.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    DoctorModel.countDocuments(filter),
  ]);

  return {
    data,
    meta: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getDoctorById(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ApiError(404, "Doctor not found.");
  }
  const doctor = await DoctorModel.findById(id).populate("departmentId").lean();
  if (!doctor) throw new ApiError(404, "Doctor not found.");
  return doctor;
}

export async function getDoctorByUserId(userId: string) {
  const doctor = await DoctorModel.findOne({ userId }).lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  return doctor;
}

export interface UpsertDoctorProfilePayload {
  name: string;
  departmentId: string;
  specialties?: string[];
  qualifications?: string[];
  experienceYears: number;
  medicalLicenseNumber: string;
  consultationFee: number;
  clinicAffiliation?: string;
  location: string;
  consultationModes?: Array<"ONLINE" | "IN_PERSON">;
  bio?: string;
  image?: string;
}

export async function upsertMyDoctorProfile(user: { id: string; email: string; name: string; image?: string | null }, payload: UpsertDoctorProfilePayload) {
  const department = await DepartmentModel.findById(payload.departmentId).lean();
  if (!department) throw new ApiError(400, "Invalid department.");

  const update = {
    userId: user.id,
    name: payload.name?.trim() || user.name,
    email: user.email,
    image: payload.image?.trim() || user.image || undefined,
    departmentId: department._id,
    departmentName: department.name,
    specialties: (payload.specialties ?? []).filter(Boolean),
    qualifications: (payload.qualifications ?? []).filter(Boolean),
    experienceYears: Number(payload.experienceYears ?? 0),
    medicalLicenseNumber: payload.medicalLicenseNumber?.trim(),
    consultationFee: Number(payload.consultationFee ?? 0),
    clinicAffiliation: payload.clinicAffiliation?.trim() || undefined,
    location: payload.location?.trim(),
    consultationModes: payload.consultationModes?.length ? payload.consultationModes : ["ONLINE"],
    bio: payload.bio?.trim() || undefined,
  };

  if (!update.medicalLicenseNumber || !update.location || Number.isNaN(update.consultationFee)) {
    throw new ApiError(400, "Please provide license number, location, and consultation fee.");
  }

  const existing = await DoctorModel.findOne({ userId: user.id });
  if (existing) {
    Object.assign(existing, update);
    // keep verification status unless admin changed it
    await existing.save();
    return existing.toObject();
  }

  const created = await DoctorModel.create({
    ...update,
    verificationStatus: "PENDING",
    ratingAverage: 0,
    ratingCount: 0,
    isFeatured: false,
  });
  return created.toObject();
}