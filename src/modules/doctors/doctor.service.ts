import { FilterQuery, SortOrder, Types } from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { DoctorDocument, DoctorModel } from "./doctor.model.js";
import { DepartmentModel } from "../departments/department.model.js";
import { SlotModel } from "../slots/slot.model.js";
import { isSlotInPast, todayInDhaka } from "../../utils/dateTime.js";
import { PlatformSettingsModel } from "../admin/platform-settings.model.js";

export type DoctorGender = "MALE" | "FEMALE" | "OTHER";

export function isSyntheticDoctorUserId(userId: string): boolean {
  return userId.startsWith("admin-") || userId.startsWith("demo-catalog:");
}

export interface DoctorQuery {
  search?: string;
  department?: string;
  location?: string;
  gender?: string;
  minFee?: string;
  maxFee?: string;
  minRating?: string;
  sortBy?: string;
  sortOrder?: string;
  page?: string;
  limit?: string;
}

function parseInteger(value: string | undefined, fallback: number, field: string, maximum?: number) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || (maximum !== undefined && parsed > maximum)) {
    throw new ApiError(400, `${field} must be a valid positive integer.`);
  }
  return parsed;
}

function parseNonNegativeNumber(value: string | undefined, field: string) {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new ApiError(400, `${field} must be a valid non-negative number.`);
  }
  return parsed;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isDoctorGender(value: string): value is DoctorGender {
  return value === "MALE" || value === "FEMALE" || value === "OTHER";
}

async function addAvailability<T extends { _id: Types.ObjectId }>(doctors: T[]) {
  if (!doctors.length) return doctors.map((doctor) => ({ ...doctor, isAvailable: false }));
  const now = new Date();
  const today = todayInDhaka(now);
  const doctorIds = doctors.map((doctor) => doctor._id);
  const [laterDoctorIds, todaySlots] = await Promise.all([
    SlotModel.distinct("doctorId", {
      doctorId: { $in: doctorIds },
      date: { $gt: today },
      isActive: true,
      isBooked: false,
    }),
    SlotModel.find({
      doctorId: { $in: doctorIds },
      date: today,
      isActive: true,
      isBooked: false,
    }).select("doctorId date startTime").lean(),
  ]);
  const availableIds = new Set([
    ...laterDoctorIds.map(String),
    ...todaySlots
      .filter((slot) => !isSlotInPast(slot.date, slot.startTime, now))
      .map((slot) => String(slot.doctorId)),
  ]);
  return doctors.map((doctor) => ({
    ...doctor,
    isAvailable: availableIds.has(String(doctor._id)),
  }));
}

export async function listDoctors(query: DoctorQuery, featuredOnly = false) {
  const page = parseInteger(query.page, 1, "page");
  const limit = parseInteger(query.limit, 10, "limit", 50);
  const skip = (page - 1) * limit;

  const filter: FilterQuery<DoctorDocument> = {
    verificationStatus: "APPROVED",
  };
  if (featuredOnly) filter.isFeatured = true;

  if (query.search) {
    const regex = new RegExp(escapeRegex(query.search.trim().slice(0, 120)), "i");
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
      : await DepartmentModel.findOne({ slug: dept.toLowerCase(), isActive: true }).lean();
    if (byDept?.isActive) {
      filter.departmentId = byDept._id;
    } else {
      return {
        data: [],
        meta: { page, limit, total: 0, totalPages: 0 },
      };
    }
  } else {
    const activeDepartmentIds = await DepartmentModel.distinct("_id", { isActive: true });
    filter.departmentId = { $in: activeDepartmentIds };
  }

  if (query.location) {
    filter.location = new RegExp(escapeRegex(query.location.trim().slice(0, 120)), "i");
  }

  if (query.gender) {
    if (!isDoctorGender(query.gender)) {
      throw new ApiError(400, "Invalid gender filter.");
    }
    filter.gender = query.gender;
  }

  const minFee = parseNonNegativeNumber(query.minFee, "minFee");
  const maxFee = parseNonNegativeNumber(query.maxFee, "maxFee");
  if (minFee !== undefined && maxFee !== undefined && minFee > maxFee) {
    throw new ApiError(400, "minFee cannot be greater than maxFee.");
  }
  if (minFee !== undefined || maxFee !== undefined) {
    filter.consultationFee = {
      ...(minFee !== undefined ? { $gte: minFee } : {}),
      ...(maxFee !== undefined ? { $lte: maxFee } : {}),
    };
  }

  const minRating = parseNonNegativeNumber(query.minRating, "minRating");
  if (minRating !== undefined && minRating > 5) {
    throw new ApiError(400, "minRating cannot be greater than 5.");
  }
  if (minRating !== undefined) {
    filter.ratingAverage = { $gte: minRating };
  }

  const sortFieldMap: Record<string, string> = {
    rating: "ratingAverage",
    fee: "consultationFee",
    experience: "experienceYears",
    createdAt: "createdAt",
    name: "name",
  };
  const requestedSort = query.sortBy ?? "rating";
  if (!Object.prototype.hasOwnProperty.call(sortFieldMap, requestedSort)) {
    throw new ApiError(400, "Invalid sort field.");
  }
  if (query.sortOrder !== undefined && query.sortOrder !== "asc" && query.sortOrder !== "desc") {
    throw new ApiError(400, "sortOrder must be asc or desc.");
  }
  const sortField = sortFieldMap[requestedSort];
  const sortOrder: SortOrder = query.sortOrder === "asc" ? 1 : -1;
  const sort: Record<string, SortOrder> = { [sortField]: sortOrder, _id: -1 };

  const [data, total] = await Promise.all([
    DoctorModel.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    DoctorModel.countDocuments(filter),
  ]);

  return {
    data: await addAvailability(data),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function listFeaturedDoctors(query: DoctorQuery) {
  return listDoctors(query, true);
}

export async function listDoctorsByDepartment(slug: string, query: DoctorQuery) {
  const department = await DepartmentModel.findOne({ slug: slug.toLowerCase(), isActive: true }).lean();
  if (!department) throw new ApiError(404, "Department not found.");
  return listDoctors({ ...query, department: department.slug });
}

export async function getDoctorById(id: string) {
  if (!Types.ObjectId.isValid(id)) {
    throw new ApiError(404, "Doctor not found.");
  }
  const doctor = await DoctorModel.findOne({
    _id: id,
    verificationStatus: "APPROVED",
  }).populate("departmentId").lean();
  if (!doctor) throw new ApiError(404, "Doctor not found.");
  const [withAvailability] = await addAvailability([doctor]);
  return withAvailability;
}

export async function getDoctorByUserId(userId: string) {
  const doctor = await DoctorModel.findOne({ userId }).lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  return doctor;
}

export const DEFAULT_DOCTOR_NOTIFICATION_PREFERENCES = {
  appointmentUpdates: true,
  scheduleUpdates: true,
  paymentUpdates: true,
};

export async function getMyNotificationPreferences(userId: string) {
  const doctor = await DoctorModel.findOne({ userId }).select("notificationPreferences").lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  return { ...DEFAULT_DOCTOR_NOTIFICATION_PREFERENCES, ...doctor.notificationPreferences };
}

export async function updateMyNotificationPreferences(userId: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ApiError(400, "Notification preferences must be an object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = new Set(["appointmentUpdates", "scheduleUpdates", "paymentUpdates"]);
  const fields = Object.keys(body);
  const unknown = fields.find((field) => !allowed.has(field));
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
  if (fields.length === 0 || fields.some((field) => typeof body[field] !== "boolean")) {
    throw new ApiError(400, "Provide at least one boolean notification preference.");
  }
  const doctor = await DoctorModel.findOne({ userId }).select("_id").lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  const updates = Object.fromEntries(fields.map((field) => [`notificationPreferences.${field}`, body[field]]));
  const updated = await DoctorModel.findByIdAndUpdate(doctor._id, { $set: updates }, { new: true })
    .select("notificationPreferences")
    .lean();
  if (!updated) throw new ApiError(404, "Doctor profile not found.");
  return { ...DEFAULT_DOCTOR_NOTIFICATION_PREFERENCES, ...updated.notificationPreferences };
}

export interface UpsertDoctorProfilePayload {
  name?: string;
  phone?: string;
  gender?: DoctorGender;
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
    "phone",
    "gender",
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
  const gender = body.gender;
  if (gender !== undefined && gender !== "MALE" && gender !== "FEMALE" && gender !== "OTHER") {
    throw new ApiError(400, "Gender must be MALE, FEMALE, or OTHER.");
  }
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
    phone: optionalText("phone", 40),
    gender,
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

export async function upsertMyDoctorProfile(
  user: { id: string; email: string; name: string; image?: string | null; phone?: string | null },
  input: unknown,
) {
  const payload = parseDoctorProfilePayload(input);
  const [department, settings] = await Promise.all([
    DepartmentModel.findOne({ _id: payload.departmentId, isActive: true }).lean(),
    PlatformSettingsModel.findOne({ key: "platform" }).select("maxConsultationFee").lean(),
  ]);
  if (!department) throw new ApiError(400, "Select an active department.");
  const maximumFee = settings?.maxConsultationFee ?? 100000;
  if (payload.consultationFee > maximumFee) {
    throw new ApiError(400, `Consultation fee cannot exceed BDT ${maximumFee.toLocaleString()}.`);
  }

  const update = {
    userId: user.id,
    name: payload.name?.trim() || user.name,
    phone: payload.phone === undefined ? user.phone || undefined : payload.phone.trim() || undefined,
    ...(payload.gender ? { gender: payload.gender } : {}),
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
    const feeChanged = existing.consultationFee !== update.consultationFee;
    Object.assign(existing, update);
    // keep verification status unless admin changed it
    await existing.save();
    if (feeChanged) {
      await SlotModel.collection.updateMany(
        {
          doctorId: { $in: [existing._id, String(existing._id)] },
          date: { $gte: todayInDhaka() },
          isActive: true,
          isBooked: false,
        },
        { $set: { fee: update.consultationFee }, $currentDate: { updatedAt: true } },
      );
    }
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