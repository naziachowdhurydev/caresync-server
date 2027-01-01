import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import {
  getAllDepartments,
  getDepartment,
  getDepartments,
  patchDepartment,
  postDepartment,
  removeDepartment,
} from "./department.controller.js";

export const departmentRouter = Router();

departmentRouter.get("/", getDepartments);
departmentRouter.get("/admin/all", authenticate, authorize("ADMIN"), getAllDepartments);
departmentRouter.get("/:slug", getDepartment);
departmentRouter.post("/", authenticate, authorize("ADMIN"), postDepartment);
departmentRouter.patch("/:id", authenticate, authorize("ADMIN"), patchDepartment);
departmentRouter.delete("/:id", authenticate, authorize("ADMIN"), removeDepartment);
