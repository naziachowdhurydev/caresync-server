import { Types } from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import {
  isSlotInPast,
  isValidDateString,
  isValidTimeString,
  todayInDhaka,
  toMinutes,
} from "../../utils/dateTime.js";
import { releaseExpiredHolds } from "../appointments/appointment.service.js";
import { ACTIVE_APPOINTMENT_STATUSES, AppointmentModel } from "../appointments/appointment.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { SlotDocument, SlotModel } from "./slot.model.js";

interface SlotPayload {
  date: string;
  startTime: string;
  endTime: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  fee: number;
}

interface StoredSlot extends Omit<SlotDocument, "doctorId"> {
  _id: Types.ObjectId;
  doctorId: Types.ObjectId | string;
}

/**
 * Legacy slot documents store doctorId as a string while newer ones store an ObjectId.
 * Mongoose casts string filters to ObjectId, so match both representations through the
 * driver filter and use the raw collection for those reads.
 */
function doctorSlotMatch(doctorId: Types.ObjectId | string): Record<string, unknown> {
  const objectId = typeof doctorId === "string" ? new Types.ObjectId(doctorId) : doctorId;
  return { doctorId: { $in: [objectId, String(doctorId)] } };
}

interface RawSlotCollection {
  find(filter: Record<string, unknown>): {
    sort(sort: Record<string, 1 | -1>): { toArray(): Promise<StoredSlot[]> };
  };
  findOne(filter: Record<string, unknown>): Promise<StoredSlot | null>;
}

function rawSlots(): RawSlotCollection {
  return SlotModel.collection as unknown as RawSlotCollection;
}

function slotIdentityKey(slot: {
  date: string;
  startTime: string;
  endTime: string;
  consultationMode: string;
}) {
  return `${slot.date}|${slot.startTime}|${slot.endTime}|${slot.consultationMode}`;
}

function assertSlotPayload(payload: SlotPayload) {
  if (!isValidDateString(payload.date)) {
    throw new ApiError(400, "A valid date (YYYY-MM-DD) is required.");
  }
  if (!isValidTimeString(payload.startTime) || !isValidTimeString(payload.endTime)) {
    throw new ApiError(400, "Valid start and end times are required.");
  }
  if (toMinutes(payload.startTime) >= toMinutes(payload.endTime)) {
    throw new ApiError(400, "Start time must be before end time.");
  }
  if (!["ONLINE", "IN_PERSON"].includes(payload.consultationMode)) {
    throw new ApiError(400, "Consultation mode must be ONLINE or IN_PERSON.");
  }
  if (typeof payload.fee !== "number" || !Number.isFinite(payload.fee) || payload.fee < 0) {
    throw new ApiError(400, "A valid consultation fee is required.");
  }
  if (isSlotInPast(payload.date, payload.startTime)) {
    throw new ApiError(400, "Slots cannot be scheduled in the past.");
  }
}

async function ensureNoOverlap(params: {
  doctorId: Types.ObjectId | string;
  date: string;
  startTime: string;
  endTime: string;
  excludeId?: string;
}) {
  const start = toMinutes(params.startTime);
  const end = toMinutes(params.endTime);
  const filter: Record<string, unknown> = {
    ...doctorSlotMatch(params.doctorId),
    date: params.date,
    isActive: true,
  };
  if (params.excludeId) {
    filter._id = { $ne: new Types.ObjectId(params.excludeId) };
  }
  const existing = await rawSlots().find(filter).sort({ startTime: 1 }).toArray();

  const conflict = existing.find((slot) => {
    const s = toMinutes(slot.startTime);
    const e = toMinutes(slot.endTime);
    return start < e && end > s;
  });

  if (conflict) {
    throw new ApiError(409, "This slot overlaps with an existing availability slot.");
  }
}

export async function createSlot(userId: string, payload: SlotPayload) {
  assertSlotPayload(payload);
  const doctor = await DoctorModel.findOne({ userId });
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  if (doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(403, "Doctor profile must be approved before creating slots.");
  }
  if (!doctor.consultationModes.includes(payload.consultationMode)) {
    throw new ApiError(400, "The doctor does not offer this consultation mode.");
  }

  await releaseExpiredHolds();
  await ensureNoOverlap({
    doctorId: doctor._id,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
  });

  // Reactivate an identical inactive slot instead of colliding with the unique slot index.
  const identical = await rawSlots().findOne({
    ...doctorSlotMatch(doctor._id),
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
    consultationMode: payload.consultationMode,
  });
  if (identical) {
    if (identical.isActive) {
      throw new ApiError(409, "This slot overlaps with an existing availability slot.");
    }
    if (identical.isBooked) {
      const activeAppointment = await AppointmentModel.exists({
        slotId: identical._id,
        status: { $in: ACTIVE_APPOINTMENT_STATUSES },
      });
      if (activeAppointment) {
        throw new ApiError(409, "This slot overlaps with an existing availability slot.");
      }
    }
    const reactivated = await SlotModel.findOneAndUpdate(
      { _id: identical._id },
      { $set: { isActive: true, isBooked: false, fee: payload.fee } },
      { new: true },
    );
    if (!reactivated) {
      throw new ApiError(404, "Slot not found.");
    }
    return reactivated;
  }

  try {
    return await SlotModel.create({
      doctorId: doctor._id,
      doctorUserId: userId,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      consultationMode: payload.consultationMode,
      fee: payload.fee,
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new ApiError(409, "This slot overlaps with an existing availability slot.");
    }
    throw error;
  }
}

export async function listDoctorSlots(doctorId: string, date?: string, mode?: string) {
  if (!Types.ObjectId.isValid(doctorId)) {
    throw new ApiError(404, "Doctor not found.");
  }
  const doctor = await DoctorModel.findOne({
    _id: doctorId,
    verificationStatus: "APPROVED",
  }).lean();
  if (!doctor) {
    throw new ApiError(404, "Doctor not found.");
  }
  if (date !== undefined && !isValidDateString(date)) {
    throw new ApiError(400, "A valid date (YYYY-MM-DD) is required.");
  }
  if (mode !== undefined && mode !== "" && !["ONLINE", "IN_PERSON"].includes(mode)) {
    throw new ApiError(400, "Consultation mode must be ONLINE or IN_PERSON.");
  }

  await releaseExpiredHolds();

  const rawFilter: Record<string, unknown> = {
    ...doctorSlotMatch(doctor._id),
  };
  if (date) {
    rawFilter.date = date;
  } else {
    rawFilter.date = { $gte: todayInDhaka() };
  }
  if (mode) {
    rawFilter.consultationMode = mode as "ONLINE" | "IN_PERSON";
  }

  const slots = await rawSlots().find(rawFilter).sort({ date: 1, startTime: 1 }).toArray();
  const activeAppointments = await AppointmentModel.find({
    doctorId: doctor._id,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  })
    .select("slotId appointmentDate startTime")
    .lean();
  const occupiedKeys = new Set(
    activeAppointments.flatMap((item) => [
      `${String(item.slotId)}|${item.appointmentDate}|${item.startTime}`,
      `${item.appointmentDate}|${item.startTime}`,
    ]),
  );

  const groupedSlots = new Map<string, StoredSlot[]>();
  for (const slot of slots) {
    const key = slotIdentityKey(slot);
    const group = groupedSlots.get(key) ?? [];
    group.push(slot);
    groupedSlots.set(key, group);
  }

  const result = [];
  for (const group of groupedSlots.values()) {
    const slot =
      group.find((candidate) => candidate.isActive && !candidate.isBooked) ??
      group.find((candidate) => candidate.isActive) ??
      group[0];
    const isBooked =
      group.some((candidate) => candidate.isBooked) ||
      group.some(
        (candidate) =>
          occupiedKeys.has(`${String(candidate._id)}|${candidate.date}|${candidate.startTime}`) ||
          occupiedKeys.has(`${candidate.date}|${candidate.startTime}`),
      );
    const isActive = group.some((candidate) => candidate.isActive);
    const isPast = isSlotInPast(slot.date, slot.startTime);
    const available = isActive && !isBooked && !isPast;
    result.push({
      ...slot,
      isActive,
      isBooked,
      available,
      reason: available
        ? null
        : !isActive
          ? "Slot is inactive."
          : isBooked
            ? "Slot is already booked."
            : "Slot is in the past.",
    });
  }
  return result;
}

export async function getSlotAvailability(slotId: string) {
  if (!Types.ObjectId.isValid(slotId)) {
    throw new ApiError(404, "Slot not found.");
  }
  await releaseExpiredHolds();
  const slot = await SlotModel.findById(slotId).lean();
  if (!slot) {
    throw new ApiError(404, "Slot not found.");
  }

  let isBooked = slot.isBooked;
  const activeAppointment = await AppointmentModel.exists({
    $or: [
      { slotId: slot._id },
      {
        doctorId: new Types.ObjectId(String(slot.doctorId)),
        appointmentDate: slot.date,
        startTime: slot.startTime,
      },
    ],
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (activeAppointment) {
    isBooked = true;
  }

  const isPast = isSlotInPast(slot.date, slot.startTime);
  const available = slot.isActive && !isBooked && !isPast;
  return {
    _id: slot._id,
    slotId: String(slot._id),
    available,
    isBooked,
    isActive: slot.isActive,
    isPast,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
    consultationMode: slot.consultationMode,
    reason: available
      ? null
      : !slot.isActive
        ? "Slot is inactive."
        : isBooked
          ? "Slot is already booked."
          : "Slot is in the past.",
  };
}

export async function listMySlots(userId: string) {
  await releaseExpiredHolds();
  return SlotModel.find({ doctorUserId: userId }).sort({ date: 1, startTime: 1 }).lean();
}

export async function updateSlot(userId: string, slotId: string, payload: Partial<SlotPayload>) {
  if (!Types.ObjectId.isValid(slotId)) {
    throw new ApiError(404, "Slot not found.");
  }
  await releaseExpiredHolds();
  const slot = await SlotModel.findOne({ _id: slotId, doctorUserId: userId });
  if (!slot) throw new ApiError(404, "Slot not found.");
  if (!slot.isActive) throw new ApiError(409, "Inactive slots cannot be edited.");
  if (slot.isBooked) throw new ApiError(409, "Booked slots cannot be edited.");

  const next: SlotPayload = {
    date: typeof payload.date === "string" ? payload.date : slot.date,
    startTime: typeof payload.startTime === "string" ? payload.startTime : slot.startTime,
    endTime: typeof payload.endTime === "string" ? payload.endTime : slot.endTime,
    consultationMode: payload.consultationMode ?? slot.consultationMode,
    fee: typeof payload.fee === "number" ? payload.fee : slot.fee,
  };
  assertSlotPayload(next);
  await ensureNoOverlap({
    doctorId: slot.doctorId,
    date: next.date,
    startTime: next.startTime,
    endTime: next.endTime,
    excludeId: slotId,
  });

  Object.assign(slot, next);
  try {
    await slot.save();
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new ApiError(409, "This slot overlaps with an existing availability slot.");
    }
    throw error;
  }
  return slot.toObject();
}

export async function deleteSlot(userId: string, slotId: string) {
  if (!Types.ObjectId.isValid(slotId)) {
    throw new ApiError(404, "Slot not found.");
  }
  await releaseExpiredHolds();
  const slot = await SlotModel.findOne({ _id: slotId, doctorUserId: userId });
  if (!slot) throw new ApiError(404, "Slot not found.");
  if (slot.isBooked) throw new ApiError(409, "Booked slots cannot be deleted.");
  slot.isActive = false;
  await slot.save();
  return slot.toObject();
}
