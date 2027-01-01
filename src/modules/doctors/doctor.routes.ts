import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import {
  getDoctor,
  getDoctors,
  getDoctorsByDepartment,
  getFeaturedDoctors,
  getMyDoctorProfile,
  upsertMyDoctorProfileHandler,
} from "./doctor.controller.js";

export const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/featured", getFeaturedDoctors);
doctorRouter.get("/department/:slug", getDoctorsByDepartment);
doctorRouter.get("/me/profile", authenticate, authorize("OPERATOR"), getMyDoctorProfile);
doctorRouter.put("/me/profile", authenticate, authorize("OPERATOR"), upsertMyDoctorProfileHandler);
doctorRouter.get("/:id", getDoctor);
