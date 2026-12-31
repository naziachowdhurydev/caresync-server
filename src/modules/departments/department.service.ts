import { ApiError } from "../../utils/ApiError.js";
import { DepartmentModel } from "./department.model.js";

export interface DepartmentPayload {
  name: string;
  slug: string;
  description: string;
  icon: string;
  imageUrl?: string;
  isActive?: boolean;
}

export async function listDepartments() {
  return DepartmentModel.find({ isActive: true }).sort({ name: 1 }).lean();
}

export async function listAllDepartments() {
  return DepartmentModel.find().sort({ name: 1 }).lean();
}

export async function createDepartment(payload: DepartmentPayload) {
  const exists = await DepartmentModel.findOne({
    $or: [{ name: payload.name }, { slug: payload.slug.toLowerCase() }],
  });
  if (exists) {
    throw new ApiError(409, "Department already exists.");
  }
  return DepartmentModel.create({ ...payload, slug: payload.slug.toLowerCase() });
}

export async function updateDepartment(id: string, payload: Partial<DepartmentPayload>) {
  const updated = await DepartmentModel.findByIdAndUpdate(
    id,
    { ...payload, ...(payload.slug ? { slug: payload.slug.toLowerCase() } : {}) },
    { new: true, runValidators: true },
  );
  if (!updated) throw new ApiError(404, "Department not found.");
  return updated;
}

export async function deleteDepartment(id: string) {
  const deleted = await DepartmentModel.findByIdAndDelete(id);
  if (!deleted) throw new ApiError(404, "Department not found.");
  return deleted;
}
