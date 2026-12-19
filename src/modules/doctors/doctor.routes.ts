import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { getDoctor, getDoctors, getMyDoctorProfile } from "./doctor.controller";

export const doctorRouter = Router();

doctorRouter.get("/", getDoctors);
doctorRouter.get("/me/profile", authenticate, authorize("OPERATOR"), getMyDoctorProfile);
doctorRouter.get("/:id", getDoctor);
