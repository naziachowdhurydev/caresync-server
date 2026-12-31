import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { getDoctor, getDoctors, getMyDoctorProfile, upsertMyDoctorProfileHandler } from "./doctor.controller.js";

export const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/me/profile", authenticate, authorize("OPERATOR"), getMyDoctorProfile);
doctorRouter.put("/me/profile", authenticate, authorize("OPERATOR"), upsertMyDoctorProfileHandler);
doctorRouter.get("/:id", getDoctor);
