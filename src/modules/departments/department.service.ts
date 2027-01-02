import { ApiError } from "../../utils/ApiError.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { DepartmentModel } from "./department.model.js";
import { Types } from "mongoose";

export interface DepartmentPayload {
  name: string;
  slug: string;
  description: string;
  icon: string;
  imageUrl?: string;
  isActive?: boolean;
}

const departmentFields = ["name", "slug", "description", "icon", "imageUrl", "isActive"] as const;

function readDepartmentPayload(value: unknown, partial: boolean): Partial<DepartmentPayload> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "A department object is required.");
  }
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).find((key) => !departmentFields.includes(key as (typeof departmentFields)[number]));
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);

  const result: Partial<DepartmentPayload> = {};
  for (const key of ["name", "slug", "description", "icon"] as const) {
    const field = body[key];
    if (field === undefined && partial) continue;
    if (typeof field !== "string" || !field.trim()) {
      throw new ApiError(400, `${key} is required.`);
    }
    const text = field.trim();
    const maxLength = key === "description" ? 2000 : key === "name" ? 120 : 80;
    if (text.length > maxLength) throw new ApiError(400, `${key} must be at most ${maxLength} characters.`);
    if (key === "name") result.name = text;
    else if (key === "slug") {
      const slug = text.toLowerCase();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ApiError(400, "Slug must contain lowercase letters, numbers, and hyphens.");
      result.slug = slug;
    } else if (key === "description") result.description = text;
    else result.icon = text;
  }

  if (body.imageUrl !== undefined) {
    if (typeof body.imageUrl !== "string" || body.imageUrl.trim().length > 2000) {
      throw new ApiError(400, "imageUrl must be a valid URL with at most 2000 characters.");
    }
    const imageUrl = body.imageUrl.trim();
    if (imageUrl) {
      let parsed: URL;
      try {
        parsed = new URL(imageUrl);
      } catch {
        throw new ApiError(400, "imageUrl must be a valid HTTP or HTTPS URL.");
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new ApiError(400, "imageUrl must be a valid HTTP or HTTPS URL.");
      }
    }
    result.imageUrl = imageUrl;
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== "boolean") throw new ApiError(400, "isActive must be a boolean.");
    result.isActive = body.isActive;
  }
  if (partial && Object.keys(result).length === 0) {
    throw new ApiError(400, "No department fields were provided.");
  }
  return result;
}

export async function listDepartments() {
  const [departments, counts] = await Promise.all([
    DepartmentModel.find({ isActive: true }).sort({ name: 1 }).lean(),
    DoctorModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { verificationStatus: "APPROVED" } },
      { $group: { _id: "$departmentId", count: { $sum: 1 } } },
    ]),
  ]);
  const countByDepartmentId = new Map(counts.map((item) => [String(item._id), item.count]));
  return departments.map((department) => ({
    ...department,
    doctorCount: countByDepartmentId.get(String(department._id)) ?? 0,
  }));
}

export async function getDepartmentBySlug(slug: string) {
  const department = await DepartmentModel.findOne({ slug: slug.toLowerCase(), isActive: true }).lean();
  if (!department) throw new ApiError(404, "Department not found.");
  const doctorCount = await DoctorModel.countDocuments({
    departmentId: department._id,
    verificationStatus: "APPROVED",
  });
  return { ...department, doctorCount };
}

export async function listAllDepartments() {
  const [departments, counts] = await Promise.all([
    DepartmentModel.find().sort({ name: 1 }).lean(),
    DoctorModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $group: { _id: "$departmentId", count: { $sum: 1 } } },
    ]),
  ]);
  const countByDepartmentId = new Map(counts.map((item) => [String(item._id), item.count]));
  return departments.map((department) => ({
    ...department,
    doctorCount: countByDepartmentId.get(String(department._id)) ?? 0,
  }));
}

export async function createDepartment(value: unknown) {
  const payload = readDepartmentPayload(value, false) as DepartmentPayload;
  const exists = await DepartmentModel.findOne({
    $or: [{ name: new RegExp(`^${payload.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }, { slug: payload.slug }],
  });
  if (exists) {
    throw new ApiError(409, "Department already exists.");
  }
  return DepartmentModel.create({ ...payload, slug: payload.slug.toLowerCase() });
}

export async function updateDepartment(id: string, value: unknown) {
  if (!Types.ObjectId.isValid(id)) throw new ApiError(400, "Invalid department ID.");
  const payload = readDepartmentPayload(value, true);
  const current = await DepartmentModel.findById(id).select("name").lean();
  if (!current) throw new ApiError(404, "Department not found.");
  const duplicate = await DepartmentModel.findOne({
    _id: { $ne: id },
    $or: [
      ...(payload.name
        ? [{ name: new RegExp(`^${payload.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }]
        : []),
      ...(payload.slug ? [{ slug: payload.slug }] : []),
    ],
  });
  if (duplicate) throw new ApiError(409, "A department with this name or slug already exists.");
  const updated = await DepartmentModel.findByIdAndUpdate(
    id,
    { ...payload, ...(payload.slug ? { slug: payload.slug.toLowerCase() } : {}) },
    { new: true, runValidators: true },
  );
  if (!updated) throw new ApiError(404, "Department not found.");
  if (payload.name && payload.name !== current.name) {
    await DoctorModel.updateMany(
      { departmentId: updated._id },
      { $set: { departmentName: payload.name } },
    );
  }
  return updated;
}

export async function deleteDepartment(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new ApiError(400, "Invalid department ID.");
  const department = await DepartmentModel.findById(id).lean();
  if (!department) throw new ApiError(404, "Department not found.");

  const [doctorReference, appointmentReference] = await Promise.all([
    DoctorModel.exists({ departmentId: department._id }),
    AppointmentModel.exists({ departmentName: department.name }),
  ]);
  if (doctorReference || appointmentReference) {
    throw new ApiError(409, "Department is referenced by doctors or appointments and cannot be deleted.");
  }

  await DepartmentModel.deleteOne({ _id: department._id });
  return department;
}
