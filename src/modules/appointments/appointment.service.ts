import mongoose from "mongoose";
import { ApiError } from "../../utils/ApiError";
import { AuthUser } from "../../types";
import { SlotModel } from "../slots/slot.model";
import { DoctorModel } from "../doctors/doctor.model";
import { AppointmentModel } from "./appointment.model";

interface CreateAppointmentPayload {
  doctorId: string;
  slotId: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  symptoms?: string;
}

export async function createAppointment(user: AuthUser, payload: CreateAppointmentPayload) {
  const { doctorId, slotId, consultationMode, symptoms } = payload;
  if (!doctorId || !slotId) throw new ApiError(400, "Doctor and slot are required.");
  if (!["ONLINE", "IN_PERSON"].includes(consultationMode)) {
    throw new ApiError(400, "Invalid consultation mode.");
  }

  const doctor = await DoctorModel.findById(doctorId).lean();
  if (!doctor || doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(404, "Doctor not available.");
  }

  const session = await mongoose.startSession();
  try {
    let appointmentDoc;

    await session.withTransaction(async () => {
      const slot = await SlotModel.findOneAndUpdate(
        { _id: slotId, doctorId: doctor._id, isActive: true, isBooked: false },
        { $set: { isBooked: true } },
        { new: true, session },
      );

      if (!slot) {
        throw new ApiError(409, "This slot is no longer available.");
      }

      if (slot.consultationMode !== consultationMode) {
        throw new ApiError(400, "Selected consultation mode does not match the slot.");
      }

      const existing = await AppointmentModel.findOne({
        doctorId: doctor._id,
        slotId: slot._id,
        appointmentDate: slot.date,
        status: { $in: ["PENDING", "CONFIRMED", "IN_PROGRESS"] },
      }).session(session);

      if (existing) {
        throw new ApiError(409, "This slot has already been booked.");
      }

      const [created] = await AppointmentModel.create(
        [
          {
            patientId: user.id,
            patientName: user.name,
            patientEmail: user.email,
            patientImage: user.image ?? undefined,
            doctorId: doctor._id,
            doctorUserId: doctor.userId,
            doctorName: doctor.name,
            departmentName: doctor.departmentName,
            slotId: slot._id,
            appointmentDate: slot.date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            consultationMode,
            symptoms: typeof symptoms === "string" ? symptoms.trim() : undefined,
            status: "PENDING",
            paymentStatus: "PENDING",
            totalAmount: slot.fee,
          },
        ],
        { session },
      );

      appointmentDoc = created;
    });

    return appointmentDoc;
  } catch (error) {
    // Fallback for environments without transaction support: attempt atomic claim without session.
    if (error instanceof ApiError) throw error;
    const message = error instanceof Error ? error.message : "";
    const txUnsupported = message.includes("Transaction numbers") || message.includes("replica set");
    if (!txUnsupported) throw error;

    const slot = await SlotModel.findOneAndUpdate(
      { _id: slotId, doctorId: doctor._id, isActive: true, isBooked: false },
      { $set: { isBooked: true } },
      { new: true },
    );
    if (!slot) throw new ApiError(409, "This slot is no longer available.");
    if (slot.consultationMode !== consultationMode) {
      await SlotModel.findByIdAndUpdate(slot._id, { $set: { isBooked: false } });
      throw new ApiError(400, "Selected consultation mode does not match the slot.");
    }

    try {
      const created = await AppointmentModel.create({
        patientId: user.id,
        patientName: user.name,
        patientEmail: user.email,
        patientImage: user.image ?? undefined,
        doctorId: doctor._id,
        doctorUserId: doctor.userId,
        doctorName: doctor.name,
        departmentName: doctor.departmentName,
        slotId: slot._id,
        appointmentDate: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        consultationMode,
        symptoms: typeof symptoms === "string" ? symptoms.trim() : undefined,
        status: "PENDING",
        paymentStatus: "PENDING",
        totalAmount: slot.fee,
      });
      return created;
    } catch (createError) {
      await SlotModel.findByIdAndUpdate(slot._id, { $set: { isBooked: false } });
      const err = createError as { code?: number };
      if (err.code === 11000) {
        throw new ApiError(409, "This slot has already been booked.");
      }
      throw createError;
    }
  } finally {
    await session.endSession();
  }
}

export async function listMyAppointments(userId: string) {
  return AppointmentModel.find({ patientId: userId }).sort({ createdAt: -1 }).lean();
}

export async function listDoctorAppointments(doctorUserId: string) {
  return AppointmentModel.find({ doctorUserId }).sort({ appointmentDate: 1, startTime: 1 }).lean();
}

export async function listAllAppointments() {
  return AppointmentModel.find().sort({ createdAt: -1 }).lean();
}

export async function updateAppointmentStatus(params: {
  appointmentId: string;
  actor: AuthUser;
  status: "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
}) {
  const appointment = await AppointmentModel.findById(params.appointmentId);
  if (!appointment) throw new ApiError(404, "Appointment not found.");

  const isOwnerPatient = appointment.patientId === params.actor.id;
  const isOwnerDoctor = appointment.doctorUserId === params.actor.id;
  const isAdmin = params.actor.role === "ADMIN";

  if (!isOwnerPatient && !isOwnerDoctor && !isAdmin) {
    throw new ApiError(403, "You do not have access to this appointment.");
  }

  const { status } = params;
  if (status === "CANCELLED") {
    if (!isOwnerPatient && !isOwnerDoctor && !isAdmin) throw new ApiError(403, "Not allowed.");
    if (["COMPLETED", "CANCELLED"].includes(appointment.status)) {
      throw new ApiError(409, "Appointment cannot be cancelled in its current state.");
    }
    appointment.status = "CANCELLED";
    await appointment.save();
    await SlotModel.findByIdAndUpdate(appointment.slotId, { $set: { isBooked: false } });
    return appointment;
  }

  if (!isOwnerDoctor && !isAdmin) {
    throw new ApiError(403, "Only the assigned doctor or admin can update this status.");
  }

  const allowedTransitions: Record<string, string[]> = {
    PENDING: ["CONFIRMED", "CANCELLED"],
    CONFIRMED: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["COMPLETED", "CANCELLED"],
    COMPLETED: [],
    CANCELLED: [],
  };

  const allowed = allowedTransitions[appointment.status] ?? [];
  if (!allowed.includes(status)) {
    throw new ApiError(409, `Cannot change status from ${appointment.status} to ${status}.`);
  }

  appointment.status = status;
  await appointment.save();
  return appointment;
}
