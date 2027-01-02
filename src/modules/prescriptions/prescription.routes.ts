import { Router } from "express";
import PDFDocument from "pdfkit";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { requireVerifiedOperator } from "../../middleware/requireVerifiedOperator.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { PrescriptionModel } from "./prescription.model.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { Types } from "mongoose";
import { isValidDateString } from "../../utils/dateTime.js";

export const prescriptionRouter = Router();

prescriptionRouter.post(
  "/",
  authenticate,
  authorize("OPERATOR"),
  requireVerifiedOperator,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      throw new ApiError(400, "A prescription object is required.");
    }
    const body = req.body as Record<string, unknown>;
    const allowed = new Set(["appointmentId", "diagnosis", "medications", "instructions", "consultationNotes", "followUpDate"]);
    const unknown = Object.keys(body).find((key) => !allowed.has(key));
    if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
    if (typeof body.appointmentId !== "string" || !Types.ObjectId.isValid(body.appointmentId)) {
      throw new ApiError(400, "A valid appointment ID is required.");
    }
    if (typeof body.diagnosis !== "string" || !body.diagnosis.trim()) throw new ApiError(400, "Diagnosis is required.");
    if (body.instructions !== undefined && typeof body.instructions !== "string") {
      throw new ApiError(400, "Instructions must be a string.");
    }
    if (body.consultationNotes !== undefined && typeof body.consultationNotes !== "string") {
      throw new ApiError(400, "Consultation notes must be a string.");
    }
    if (body.followUpDate !== undefined && typeof body.followUpDate !== "string") {
      throw new ApiError(400, "Follow-up date must be a date string.");
    }
    if (typeof body.followUpDate === "string" && body.followUpDate && !isValidDateString(body.followUpDate)) {
      throw new ApiError(400, "Follow-up date must use YYYY-MM-DD.");
    }
    if (body.diagnosis.trim().length > 1000) throw new ApiError(400, "Diagnosis must be 1000 characters or less.");
    if (typeof body.instructions === "string" && body.instructions.length > 2000) throw new ApiError(400, "Instructions must be 2000 characters or less.");
    if (typeof body.consultationNotes === "string" && body.consultationNotes.length > 5000) {
      throw new ApiError(400, "Consultation notes must be 5000 characters or less.");
    }
    if (body.medications !== undefined && !Array.isArray(body.medications)) {
      throw new ApiError(400, "Medications must be a list.");
    }
    const medicationList = Array.isArray(body.medications) ? body.medications : [];
    if (medicationList.length > 30) throw new ApiError(400, "A prescription can contain up to 30 medications.");
    const meds = medicationList.map((value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new ApiError(400, "Every medication must be an object.");
      }
      const medication = value as Record<string, unknown>;
      if (
        typeof medication.name !== "string" ||
        !medication.name.trim() ||
        typeof medication.dosage !== "string" ||
        !medication.dosage.trim() ||
        typeof medication.frequency !== "string" ||
        !medication.frequency.trim() ||
        typeof medication.duration !== "string" ||
        !medication.duration.trim()
      ) {
        throw new ApiError(400, "Every medication must include a name, dosage, frequency and duration.");
      }
      return {
        name: medication.name.trim().slice(0, 150),
        dosage: medication.dosage.trim().slice(0, 100),
        frequency: medication.frequency.trim().slice(0, 100),
        duration: medication.duration.trim().slice(0, 100),
      };
    });
    if (meds.length === 0) throw new ApiError(400, "At least one medication is required.");

    const appointment = await AppointmentModel.findById(body.appointmentId);
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (appointment.doctorUserId !== req.user!.id) throw new ApiError(403, "Not allowed.");
    if (!["CONFIRMED", "IN_PROGRESS", "COMPLETED"].includes(appointment.status)) {
      throw new ApiError(400, "Prescription can only be created for confirmed/completed appointments.");
    }

    const doctor = await DoctorModel.findOne({ userId: req.user!.id }).lean();
    const existing = await PrescriptionModel.findOne({ appointmentId: appointment._id });
    const payload = {
      appointmentId: appointment._id,
      doctorId: appointment.doctorId,
      doctorName: appointment.doctorName,
      doctorRegistrationNumber: doctor?.medicalLicenseNumber,
      patientId: appointment.patientId,
      patientName: appointment.patientName,
      diagnosis: body.diagnosis.trim(),
      medications: meds,
      instructions: typeof body.instructions === "string" ? body.instructions.trim() || undefined : undefined,
      consultationNotes: typeof body.consultationNotes === "string" ? body.consultationNotes.trim() || undefined : undefined,
      followUpDate: typeof body.followUpDate === "string" ? body.followUpDate.trim() || undefined : undefined,
    };

    const data = existing
      ? await PrescriptionModel.findByIdAndUpdate(existing._id, { $set: payload }, { new: true })
      : await PrescriptionModel.create(payload);

    sendResponse({ res, statusCode: 201, message: "Prescription saved successfully", data });
  }),
);

prescriptionRouter.get(
  "/doctor/mine",
  authenticate,
  authorize("OPERATOR"),
  requireVerifiedOperator,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const doctor = await DoctorModel.findOne({ userId: req.user!.id }).select("_id").lean();
    if (!doctor) throw new ApiError(404, "Doctor profile not found.");
    const data = await PrescriptionModel.find({ doctorId: doctor._id }).sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Doctor prescriptions retrieved successfully", data });
  }),
);

prescriptionRouter.get(
  "/mine",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await PrescriptionModel.find({ patientId: req.user!.id }).sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Prescriptions retrieved successfully", data });
  }),
);

prescriptionRouter.get(
  "/appointment/:appointmentId",
  authenticate,
  requireVerifiedOperator,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await PrescriptionModel.findOne({ appointmentId: req.params.appointmentId }).lean();
    if (!data) throw new ApiError(404, "Prescription not found.");
    const isOwner = data.patientId === req.user!.id;
    const isDoctor =
      req.user!.role === "OPERATOR" &&
      data.doctorId &&
      String(data.doctorId) ===
        String((await DoctorModel.findOne({ userId: req.user!.id }).select("_id").lean())?._id);
    const isAdmin = req.user!.role === "ADMIN";
    if (!isOwner && !isDoctor && !isAdmin) throw new ApiError(403, "Not allowed.");
    sendResponse({ res, statusCode: 200, message: "Prescription retrieved successfully", data });
  }),
);

prescriptionRouter.get(
  "/:id/pdf",
  authenticate,
  requireVerifiedOperator,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await PrescriptionModel.findById(req.params.id).lean();
    if (!data) throw new ApiError(404, "Prescription not found.");
    const isOwner = data.patientId === req.user!.id;
    const isAdmin = req.user!.role === "ADMIN";
    let isDoctorOwner = false;
    if (req.user!.role === "OPERATOR") {
      const doctor = await DoctorModel.findOne({ userId: req.user!.id }).lean();
      isDoctorOwner = !!doctor && String(doctor._id) === String(data.doctorId);
    }
    if (!isOwner && !isAdmin && !isDoctorOwner) throw new ApiError(403, "Not allowed.");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="prescription-${String(data._id)}.pdf"`);

    const doc = new PDFDocument({ margin: 48 });
    doc.pipe(res);
    doc.fontSize(20).text("CareSync Prescription", { align: "center" });
    doc.moveDown(0.5);
    doc.fontSize(10).fillColor("#555555").text(`Generated: ${new Date().toLocaleString()}`, { align: "center" });
    doc.moveDown();
    doc.fillColor("#000000").fontSize(12).text(`Doctor: ${data.doctorName}`);
    if (data.doctorRegistrationNumber) doc.text(`License: ${data.doctorRegistrationNumber}`);
    doc.text(`Patient: ${data.patientName}`);
    doc.text(`Diagnosis: ${data.diagnosis}`);
    if (data.followUpDate) doc.text(`Follow-up: ${data.followUpDate}`);
    doc.moveDown();
    doc.fontSize(13).text("Medications", { underline: true });
    doc.moveDown(0.5);
    data.medications.forEach((m, i) => {
      doc.fontSize(11).text(`${i + 1}. ${m.name} - ${m.dosage}, ${m.frequency}, ${m.duration}`);
    });
    if (data.instructions) {
      doc.moveDown();
      doc.fontSize(13).text("Instructions", { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11).text(data.instructions);
    }
    if (data.consultationNotes) {
      doc.moveDown();
      doc.fontSize(13).text("Consultation notes", { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11).text(data.consultationNotes);
    }
    doc.moveDown(2);
    doc.fontSize(9).fillColor("#555555").text("This document is generated for informational continuity of care and is not a substitute for emergency services.", { align: "center" });
    doc.end();
  }),
);
