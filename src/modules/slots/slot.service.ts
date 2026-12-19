import { ApiError } from "../../utils/ApiError";
import { DoctorModel } from "../doctors/doctor.model";
import { SlotModel } from "./slot.model";

interface SlotPayload {
  date: string;
  startTime: string;
  endTime: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  fee: number;
}

function isValidTime(value: string): boolean {
  return /^\d{2}:\d{2}$/.test(value);
}

function toMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function assertSlotPayload(payload: SlotPayload) {
  if (!payload.date || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
    throw new ApiError(400, "A valid date (YYYY-MM-DD) is required.");
  }
  if (!isValidTime(payload.startTime) || !isValidTime(payload.endTime)) {
    throw new ApiError(400, "Valid start and end times are required.");
  }
  if (toMinutes(payload.startTime) >= toMinutes(payload.endTime)) {
    throw new ApiError(400, "Start time must be before end time.");
  }
  if (!["ONLINE", "IN_PERSON"].includes(payload.consultationMode)) {
    throw new ApiError(400, "Consultation mode must be ONLINE or IN_PERSON.");
  }
  if (typeof payload.fee !== "number" || Number.isNaN(payload.fee) || payload.fee < 0) {
    throw new ApiError(400, "A valid consultation fee is required.");
  }
}

async function ensureNoOverlap(params: {
  doctorId: string;
  date: string;
  startTime: string;
  endTime: string;
  excludeId?: string;
}) {
  const start = toMinutes(params.startTime);
  const end = toMinutes(params.endTime);
  const existing = await SlotModel.find({
    doctorId: params.doctorId,
    date: params.date,
    isActive: true,
    ...(params.excludeId ? { _id: { $ne: params.excludeId } } : {}),
  }).lean();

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

  await ensureNoOverlap({
    doctorId: String(doctor._id),
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
  });

  return SlotModel.create({
    doctorId: doctor._id,
    doctorUserId: userId,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
    consultationMode: payload.consultationMode,
    fee: payload.fee,
  });
}

export async function listDoctorSlots(doctorId: string, date?: string) {
  const filter: Record<string, unknown> = { doctorId, isActive: true };
  if (date) filter.date = date;
  return SlotModel.find(filter).sort({ date: 1, startTime: 1 }).lean();
}

export async function listMySlots(userId: string) {
  return SlotModel.find({ doctorUserId: userId }).sort({ date: 1, startTime: 1 }).lean();
}

export async function updateSlot(userId: string, slotId: string, payload: Partial<SlotPayload>) {
  const slot = await SlotModel.findOne({ _id: slotId, doctorUserId: userId });
  if (!slot) throw new ApiError(404, "Slot not found.");
  if (slot.isBooked) throw new ApiError(409, "Booked slots cannot be edited.");

  const next = {
    date: payload.date ?? slot.date,
    startTime: payload.startTime ?? slot.startTime,
    endTime: payload.endTime ?? slot.endTime,
    consultationMode: payload.consultationMode ?? slot.consultationMode,
    fee: payload.fee ?? slot.fee,
  };
  assertSlotPayload(next);
  await ensureNoOverlap({
    doctorId: String(slot.doctorId),
    date: next.date,
    startTime: next.startTime,
    endTime: next.endTime,
    excludeId: slotId,
  });

  Object.assign(slot, next);
  await slot.save();
  return slot;
}

export async function deleteSlot(userId: string, slotId: string) {
  const slot = await SlotModel.findOne({ _id: slotId, doctorUserId: userId });
  if (!slot) throw new ApiError(404, "Slot not found.");
  if (slot.isBooked) throw new ApiError(409, "Booked slots cannot be deleted.");
  slot.isActive = false;
  await slot.save();
  return slot;
}
