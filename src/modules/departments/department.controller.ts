import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import {
  createDepartment,
  deleteDepartment,
  listAllDepartments,
  listDepartments,
  updateDepartment,
} from "./department.service.js";

export const getDepartments = asyncHandler(async (_req: Request, res: Response) => {
  const data = await listDepartments();
  sendResponse({ res, statusCode: 200, message: "Departments retrieved successfully", data });
});

export const getAllDepartments = asyncHandler(async (_req: Request, res: Response) => {
  const data = await listAllDepartments();
  sendResponse({ res, statusCode: 200, message: "Departments retrieved successfully", data });
});

export const postDepartment = asyncHandler(async (req: Request, res: Response) => {
  const data = await createDepartment(req.body);
  sendResponse({ res, statusCode: 201, message: "Department created successfully", data });
});

export const patchDepartment = asyncHandler(async (req: Request, res: Response) => {
  const data = await updateDepartment(req.params.id, req.body);
  sendResponse({ res, statusCode: 200, message: "Department updated successfully", data });
});

export const removeDepartment = asyncHandler(async (req: Request, res: Response) => {
  await deleteDepartment(req.params.id);
  sendResponse({ res, statusCode: 200, message: "Department deleted successfully" });
});
