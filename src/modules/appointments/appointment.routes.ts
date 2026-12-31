import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import {
  getAppointment,
  getAppointmentsAdmin,
  getDoctorQueue,
  getMyAppointments,
  patchAppointmentStatus,
  postAppointment,
} from "./appointment.controller.js";

export const appointmentRouter = Router();

appointmentRouter.use(authenticate);
appointmentRouter.post("/", authorize("USER"), postAppointment);
appointmentRouter.get("/mine", authorize("USER"), getMyAppointments);
appointmentRouter.get("/doctor/queue", authorize("OPERATOR"), getDoctorQueue);
appointmentRouter.get("/admin/all", authorize("ADMIN"), getAppointmentsAdmin);
appointmentRouter.patch("/:id/status", authorize("USER", "OPERATOR", "ADMIN"), patchAppointmentStatus);
appointmentRouter.get("/:id", getAppointment);
