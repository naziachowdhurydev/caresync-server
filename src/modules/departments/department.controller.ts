import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import { AdminAuditModel } from "../admin/admin-audit.model.js";
import {
  createDepartment,
  deleteDepartment,
  getDepartmentBySlug,
  listAllDepartments,
  listDepartments,
  updateDepartment,
} from "./department.service.js";

export const getDepartments = asyncHandler(async (_req: Request, res: Response) => {
  const data = await listDepartments();
  sendResponse({ res, statusCode: 200, message: "Departments retrieved successfully", data });
});

export const getDepartment = asyncHandler(async (req: Request, res: Response) => {
  const data = await getDepartmentBySlug(req.params.slug);
  sendResponse({ res, statusCode: 200, message: "Department retrieved successfully", data });
});

export const getAllDepartments = asyncHandler(async (_req: Request, res: Response) => {
  const data = await listAllDepartments();
  sendResponse({ res, statusCode: 200, message: "Departments retrieved successfully", data });
});

export const postDepartment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await createDepartment(req.body);
  await AdminAuditModel.create({
    adminId: req.user!.id,
    adminEmail: req.user!.email,
    action: "CREATE",
    entity: "department",
    entityId: String(data._id),
  });
  sendResponse({ res, statusCode: 201, message: "Department created successfully", data });
});

export const patchDepartment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await updateDepartment(req.params.id, req.body);
  await AdminAuditModel.create({
    adminId: req.user!.id,
    adminEmail: req.user!.email,
    action: "UPDATE",
    entity: "department",
    entityId: req.params.id,
  });
  sendResponse({ res, statusCode: 200, message: "Department updated successfully", data });
});

export const removeDepartment = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await deleteDepartment(req.params.id);
  await AdminAuditModel.create({
    adminId: req.user!.id,
    adminEmail: req.user!.email,
    action: "DELETE",
    entity: "department",
    entityId: req.params.id,
  });
  sendResponse({ res, statusCode: 200, message: "Department deleted successfully" });
});
