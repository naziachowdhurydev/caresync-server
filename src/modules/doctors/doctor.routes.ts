import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { getDoctor, getDoctors, getMyDoctorProfile, upsertMyDoctorProfileHandler } from "./doctor.controller";

export const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/me/profile", authenticate, authorize("OPERATOR"), getMyDoctorProfile);
doctorRouter.put("/me/profile", authenticate, authorize("OPERATOR"), upsertMyDoctorProfileHandler);
doctorRouter.get("/:id", getDoctor);
