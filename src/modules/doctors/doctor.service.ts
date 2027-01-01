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
  name?: string;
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

function isConsultationMode(value: unknown): value is "ONLINE" | "IN_PERSON" {
  return value === "ONLINE" || value === "IN_PERSON";
}

function parseDoctorProfilePayload(input: unknown): UpsertDoctorProfilePayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "A JSON object is required.");
  }

  const body = input as Record<string, unknown>;
  const allowedFields = new Set([
    "name",
    "departmentId",
    "specialties",
    "qualifications",
    "experienceYears",
    "medicalLicenseNumber",
    "consultationFee",
    "clinicAffiliation",
    "location",
    "consultationModes",
    "bio",
    "image",
  ]);
  const unknownField = Object.keys(body).find((field) => !allowedFields.has(field));
  if (unknownField) throw new ApiError(400, `Field "${unknownField}" is not allowed.`);

  const requiredText = (key: string, maxLength: number): string => {
    const value = body[key];
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
      throw new ApiError(400, `${key} is required and must be at most ${maxLength} characters.`);
    }
    return value.trim();
  };
  const optionalText = (key: string, maxLength: number): string | undefined => {
    const value = body[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string" || value.trim().length > maxLength) {
      throw new ApiError(400, `${key} must be a string of at most ${maxLength} characters.`);
    }
    return value.trim();
  };
  const stringList = (key: string, maxItems: number): string[] | undefined => {
    const value = body[key];
    if (value === undefined) return undefined;
    if (
      !Array.isArray(value) ||
      value.length > maxItems ||
      !value.every((item) => typeof item === "string" && item.trim().length <= 120)
    ) {
      throw new ApiError(400, `${key} must be a list of up to ${maxItems} text values.`);
    }
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  };

  const departmentId = requiredText("departmentId", 24);
  if (!Types.ObjectId.isValid(departmentId)) throw new ApiError(400, "Invalid department.");
  const experienceYears = body.experienceYears;
  const consultationFee = body.consultationFee;
  if (
    typeof experienceYears !== "number" ||
    !Number.isInteger(experienceYears) ||
    experienceYears < 0 ||
    experienceYears > 80
  ) {
    throw new ApiError(400, "Experience years must be an integer from 0 to 80.");
  }
  if (
    typeof consultationFee !== "number" ||
    !Number.isFinite(consultationFee) ||
    consultationFee < 0
  ) {
    throw new ApiError(400, "Consultation fee must be a non-negative number.");
  }

  const modes = body.consultationModes;
  let consultationModes: Array<"ONLINE" | "IN_PERSON"> | undefined;
  if (modes !== undefined) {
    if (!Array.isArray(modes) || modes.length === 0 || !modes.every(isConsultationMode)) {
      throw new ApiError(400, "Select at least one valid consultation mode.");
    }
    consultationModes = [];
    for (const mode of modes) {
      if (isConsultationMode(mode)) consultationModes.push(mode);
    }
  }

  return {
    name: optionalText("name", 100),
    departmentId,
    specialties: stringList("specialties", 20),
    qualifications: stringList("qualifications", 20),
    experienceYears,
    medicalLicenseNumber: requiredText("medicalLicenseNumber", 100),
    consultationFee,
    clinicAffiliation: optionalText("clinicAffiliation", 150),
    location: requiredText("location", 120),
    consultationModes,
    bio: optionalText("bio", 1000),
    image: optionalText("image", 2048),
  };
}

export async function upsertMyDoctorProfile(user: { id: string; email: string; name: string; image?: string | null }, input: unknown) {
  const payload = parseDoctorProfilePayload(input);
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