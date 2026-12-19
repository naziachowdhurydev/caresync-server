import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import {
  getAllDepartments,
  getDepartments,
  patchDepartment,
  postDepartment,
  removeDepartment,
} from "./department.controller";

export const departmentRouter = Router();

departmentRouter.get("/", getDepartments);
departmentRouter.get("/admin/all", authenticate, authorize("ADMIN"), getAllDepartments);
departmentRouter.post("/", authenticate, authorize("ADMIN"), postDepartment);
departmentRouter.patch("/:id", authenticate, authorize("ADMIN"), patchDepartment);
departmentRouter.delete("/:id", authenticate, authorize("ADMIN"), removeDepartment);
