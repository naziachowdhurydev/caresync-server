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
import { isSyntheticDoctorUserId } from "../doctors/doctor.service.js";
import { UserModel } from "../users/user.model.js";
import { PlatformSettingsModel } from "../admin/platform-settings.model.js";
import { SlotDocument, SlotModel } from "./slot.model.js";
import { UnavailableDateModel } from "./unavailable-date.model.js";
import { notifyOperator } from "../notifications/notification.service.js";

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

async function notifyScheduleChange(params: {
  doctorUserId: string;
  reference: string;
  message: string;
  dedupeKey: string;
}) {
  await notifyOperator({
    doctorUserId: params.doctorUserId,
    category: "SCHEDULE",
    title: "Schedule updated",
    message: params.message,
    reference: params.reference,
    dedupeKey: params.dedupeKey,
  });
}

async function assertSlotPayload(payload: SlotPayload) {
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
  const settings = await PlatformSettingsModel.findOne({ key: "platform" }).select("maxConsultationFee").lean();
  const maximumFee = settings?.maxConsultationFee ?? 100000;
  if (payload.fee > maximumFee) {
    throw new ApiError(400, `Slot fee cannot exceed BDT ${maximumFee.toLocaleString()}.`);
  }
  if (isSlotInPast(payload.date, payload.startTime)) {
    throw new ApiError(400, "Slots cannot be scheduled in the past.");
  }
}

async function assertDateAvailable(doctorId: Types.ObjectId | string, date: string) {
  const blocked = await UnavailableDateModel.exists({
    doctorId: typeof doctorId === "string" ? new Types.ObjectId(doctorId) : doctorId,
    date,
  });
  if (blocked) throw new ApiError(409, "This date is marked unavailable by the doctor.");
}

async function assertSchedulableDoctor(doctor: {
  userId: string;
  verificationStatus: string;
}) {
  if (doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(409, "Availability can only be created for approved doctors.");
  }
  if (isSyntheticDoctorUserId(doctor.userId)) return;
  const user = await UserModel.findById(doctor.userId).select("status").lean();
  if (!user || user.status !== "ACTIVE") {
    throw new ApiError(409, "Availability can only be created for active doctor accounts.");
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

async function ensureNoActiveAppointmentOverlap(params: {
  doctorId: Types.ObjectId | string;
  date: string;
  startTime: string;
  endTime: string;
}) {
  const appointments = await AppointmentModel.find({
    doctorId: typeof params.doctorId === "string" ? new Types.ObjectId(params.doctorId) : params.doctorId,
    appointmentDate: params.date,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  })
    .select("startTime endTime")
    .lean();
  const start = toMinutes(params.startTime);
  const end = toMinutes(params.endTime);
  if (appointments.some((appointment) => start < toMinutes(appointment.endTime) && end > toMinutes(appointment.startTime))) {
    throw new ApiError(409, "Availability cannot overlap with an active appointment.");
  }
}

export async function createSlot(userId: string, payload: SlotPayload) {
  await assertSlotPayload(payload);
  const doctor = await DoctorModel.findOne({ userId });
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  if (doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(403, "Doctor profile must be approved before creating slots.");
  }
  if (!doctor.consultationModes.includes(payload.consultationMode)) {
    throw new ApiError(400, "The doctor does not offer this consultation mode.");
  }

  await assertDateAvailable(doctor._id, payload.date);
  await releaseExpiredHolds();
  await ensureNoOverlap({
    doctorId: doctor._id,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
  });
  await ensureNoActiveAppointmentOverlap({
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
    await notifyScheduleChange({
      doctorUserId: userId,
      reference: String(reactivated._id),
      message: `${reactivated.date} ${reactivated.startTime} · Slot available`,
      dedupeKey: `slot:${String(reactivated._id)}:reactivated:${reactivated.updatedAt.getTime()}`,
    });
    return reactivated;
  }

  try {
    const created = await SlotModel.create({
      doctorId: doctor._id,
      doctorUserId: userId,
      date: payload.date,
      startTime: payload.startTime,
      endTime: payload.endTime,
      consultationMode: payload.consultationMode,
      fee: payload.fee,
    });
    await notifyScheduleChange({
      doctorUserId: userId,
      reference: String(created._id),
      message: `${created.date} ${created.startTime} · Slot added`,
      dedupeKey: `slot:${String(created._id)}:created`,
    });
    return created;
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

  const unavailableDates = await UnavailableDateModel.find({ doctorId: doctor._id }).select("date").lean();
  if (date && unavailableDates.some((item) => item.date === date)) return [];
  if (!date && unavailableDates.length > 0) {
    rawFilter.date = { $gte: todayInDhaka(), $nin: unavailableDates.map((item) => item.date) };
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

  const unavailable = await UnavailableDateModel.exists({ doctorId: slot.doctorId, date: slot.date });
  const isPast = isSlotInPast(slot.date, slot.startTime);
  const available = slot.isActive && !isBooked && !isPast && !unavailable;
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
      : unavailable
        ? "Doctor is unavailable on this date."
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

function readAdminSlotPayload(value: unknown, partial: boolean): Partial<SlotPayload> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "A slot object is required.");
  }
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).find(
    (key) => !["date", "startTime", "endTime", "consultationMode", "fee"].includes(key),
  );
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);

  const result: Partial<SlotPayload> = {};
  for (const key of ["date", "startTime", "endTime"] as const) {
    const field = body[key];
    if (field === undefined && partial) continue;
    if (typeof field !== "string") throw new ApiError(400, `${key} is required.`);
    result[key] = field;
  }
  if (body.consultationMode !== undefined || !partial) {
    if (body.consultationMode !== "ONLINE" && body.consultationMode !== "IN_PERSON") {
      throw new ApiError(400, "Consultation mode must be ONLINE or IN_PERSON.");
    }
    result.consultationMode = body.consultationMode;
  }
  if (body.fee !== undefined || !partial) {
    if (typeof body.fee !== "number" || !Number.isFinite(body.fee) || body.fee < 0) {
      throw new ApiError(400, "A valid consultation fee is required.");
    }
    result.fee = body.fee;
  }
  if (partial && Object.keys(result).length === 0) {
    throw new ApiError(400, "No slot fields were provided.");
  }
  return result;
}

export async function listAdminSlots(doctorId: string, date?: string) {
  if (!Types.ObjectId.isValid(doctorId)) throw new ApiError(400, "Invalid doctor ID.");
  if (date !== undefined && !isValidDateString(date)) {
    throw new ApiError(400, "A valid date (YYYY-MM-DD) is required.");
  }
  const doctor = await DoctorModel.findById(doctorId).select("_id").lean();
  if (!doctor) throw new ApiError(404, "Doctor not found.");

  await releaseExpiredHolds();
  const filter: Record<string, unknown> = { ...doctorSlotMatch(doctor._id) };
  if (date) filter.date = date;
  const slots = await rawSlots().find(filter).sort({ date: 1, startTime: 1 }).toArray();
  const appointments = await AppointmentModel.find({
    doctorId: doctor._id,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  })
    .select("slotId appointmentDate startTime")
    .lean();
  const appointmentKeys = new Set(
    appointments.flatMap((appointment) => [
      String(appointment.slotId),
      `${appointment.appointmentDate}|${appointment.startTime}`,
    ]),
  );
  return slots.map((slot) => {
    const booked =
      slot.isBooked ||
      appointmentKeys.has(String(slot._id)) ||
      appointmentKeys.has(`${slot.date}|${slot.startTime}`);
    const available = slot.isActive && !booked && !isSlotInPast(slot.date, slot.startTime);
    return {
      ...slot,
      isBooked: booked,
      available,
      reason: available
        ? null
        : !slot.isActive
          ? "Slot is inactive."
          : booked
            ? "Slot is already booked."
            : "Slot is in the past.",
    };
  });
}

export async function createAdminSlot(doctorId: string, value: unknown) {
  if (!Types.ObjectId.isValid(doctorId)) throw new ApiError(400, "Invalid doctor ID.");
  const payload = readAdminSlotPayload(value, false) as SlotPayload;
  await assertSlotPayload(payload);
  const doctor = await DoctorModel.findById(doctorId);
  if (!doctor) throw new ApiError(404, "Doctor not found.");
  await assertSchedulableDoctor(doctor);
  if (!doctor.consultationModes.includes(payload.consultationMode)) {
    throw new ApiError(400, "The doctor does not offer this consultation mode.");
  }

  await assertDateAvailable(doctor._id, payload.date);
  await releaseExpiredHolds();
  const occupiedAppointment = await AppointmentModel.exists({
    doctorId: doctor._id,
    appointmentDate: payload.date,
    startTime: payload.startTime,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (occupiedAppointment) throw new ApiError(409, "This appointment time is already booked.");
  const identity = {
    ...doctorSlotMatch(doctor._id),
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
    consultationMode: payload.consultationMode,
  };
  const existing = await rawSlots().findOne(identity);
  await ensureNoOverlap({
    doctorId: doctor._id,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
    ...(existing ? { excludeId: String(existing._id) } : {}),
  });
  await ensureNoActiveAppointmentOverlap({
    doctorId: doctor._id,
    date: payload.date,
    startTime: payload.startTime,
    endTime: payload.endTime,
  });
  if (existing) {
    const appointment = await AppointmentModel.exists({
      slotId: existing._id,
      status: { $in: ACTIVE_APPOINTMENT_STATUSES },
    });
    if (existing.isBooked || appointment) throw new ApiError(409, "This slot is already booked.");
    const reactivated = await SlotModel.findOneAndUpdate(
      { _id: existing._id, isBooked: false },
      { $set: { isActive: true, fee: payload.fee, doctorUserId: doctor.userId } },
      { new: true, runValidators: true },
    );
    if (!reactivated) throw new ApiError(409, "This slot is no longer available.");
    await notifyScheduleChange({
      doctorUserId: doctor.userId,
      reference: String(reactivated._id),
      message: `${reactivated.date} ${reactivated.startTime} · Slot available`,
      dedupeKey: `slot:${String(reactivated._id)}:reactivated:${reactivated.updatedAt.getTime()}`,
    });
    return reactivated;
  }
  try {
    const created = await SlotModel.create({ ...payload, doctorId: doctor._id, doctorUserId: doctor.userId });
    await notifyScheduleChange({
      doctorUserId: doctor.userId,
      reference: String(created._id),
      message: `${created.date} ${created.startTime} · Slot added`,
      dedupeKey: `slot:${String(created._id)}:created`,
    });
    return created;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new ApiError(409, "This slot already exists.");
    }
    throw error;
  }
}

export async function updateAdminSlot(slotId: string, value: unknown) {
  if (!Types.ObjectId.isValid(slotId)) throw new ApiError(400, "Invalid slot ID.");
  const changes = readAdminSlotPayload(value, true);
  await releaseExpiredHolds();
  const slot = await SlotModel.findById(slotId);
  if (!slot) throw new ApiError(404, "Slot not found.");
  const activeAppointment = await AppointmentModel.exists({
    $or: [
      { slotId: slot._id },
      { doctorId: slot.doctorId, appointmentDate: slot.date, startTime: slot.startTime },
    ],
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (slot.isBooked || activeAppointment) throw new ApiError(409, "Booked slots cannot be edited.");
  const doctor = await DoctorModel.findById(slot.doctorId).select("userId verificationStatus consultationModes").lean();
  if (!doctor) throw new ApiError(404, "The slot's doctor no longer exists.");
  await assertSchedulableDoctor(doctor);
  const next: SlotPayload = {
    date: changes.date ?? slot.date,
    startTime: changes.startTime ?? slot.startTime,
    endTime: changes.endTime ?? slot.endTime,
    consultationMode: changes.consultationMode ?? slot.consultationMode,
    fee: changes.fee ?? slot.fee,
  };
  await assertSlotPayload(next);
  await assertDateAvailable(slot.doctorId, next.date);
  if (!doctor.consultationModes.includes(next.consultationMode)) {
    throw new ApiError(400, "The doctor does not offer this consultation mode.");
  }
  await ensureNoOverlap({
    doctorId: slot.doctorId,
    date: next.date,
    startTime: next.startTime,
    endTime: next.endTime,
    excludeId: slotId,
  });
  await ensureNoActiveAppointmentOverlap({
    doctorId: slot.doctorId,
    date: next.date,
    startTime: next.startTime,
    endTime: next.endTime,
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
  await notifyScheduleChange({
    doctorUserId: doctor.userId,
    reference: String(slot._id),
    message: `${slot.date} ${slot.startTime} · Slot edited`,
    dedupeKey: `slot:${String(slot._id)}:updated:${slot.updatedAt.getTime()}`,
  });
  return slot.toObject();
}

export async function deleteAdminSlot(slotId: string) {
  if (!Types.ObjectId.isValid(slotId)) throw new ApiError(400, "Invalid slot ID.");
  await releaseExpiredHolds();
  const slot = await SlotModel.findById(slotId);
  if (!slot) throw new ApiError(404, "Slot not found.");
  const activeAppointment = await AppointmentModel.exists({
    $or: [
      { slotId: slot._id },
      { doctorId: slot.doctorId, appointmentDate: slot.date, startTime: slot.startTime },
    ],
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (slot.isBooked || activeAppointment) {
    throw new ApiError(409, "A slot with a booked appointment cannot be deleted.");
  }
  slot.isActive = false;
  await slot.save();
  await notifyScheduleChange({
    doctorUserId: slot.doctorUserId,
    reference: String(slot._id),
    message: `${slot.date} ${slot.startTime} · Slot deactivated`,
    dedupeKey: `slot:${String(slot._id)}:deactivated:${slot.updatedAt.getTime()}`,
  });
}

export async function updateSlot(userId: string, slotId: string, value: unknown) {
  if (!Types.ObjectId.isValid(slotId)) {
    throw new ApiError(404, "Slot not found.");
  }
  await releaseExpiredHolds();
  const slot = await SlotModel.findOne({ _id: slotId, doctorUserId: userId });
  if (!slot) throw new ApiError(404, "Slot not found.");
  if (!slot.isActive) throw new ApiError(409, "Inactive slots cannot be edited.");
  if (slot.isBooked) throw new ApiError(409, "Booked slots cannot be edited.");

  const changes = readAdminSlotPayload(value, true);
  const next: SlotPayload = {
    date: changes.date ?? slot.date,
    startTime: changes.startTime ?? slot.startTime,
    endTime: changes.endTime ?? slot.endTime,
    consultationMode: changes.consultationMode ?? slot.consultationMode,
    fee: changes.fee ?? slot.fee,
  };
  await assertSlotPayload(next);
  await assertDateAvailable(slot.doctorId, next.date);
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
  await notifyScheduleChange({
    doctorUserId: userId,
    reference: String(slot._id),
    message: `${slot.date} ${slot.startTime} · Slot edited`,
    dedupeKey: `slot:${String(slot._id)}:updated:${slot.updatedAt.getTime()}`,
  });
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
  await ensureNoActiveAppointmentOverlap({
    doctorId: slot.doctorId,
    date: slot.date,
    startTime: slot.startTime,
    endTime: slot.endTime,
  });
  slot.isActive = false;
  await slot.save();
  await notifyScheduleChange({
    doctorUserId: userId,
    reference: String(slot._id),
    message: `${slot.date} ${slot.startTime} · Slot deactivated`,
    dedupeKey: `slot:${String(slot._id)}:deactivated:${slot.updatedAt.getTime()}`,
  });
  return slot.toObject();
}

export async function listUnavailableDates(userId: string) {
  const doctor = await DoctorModel.findOne({ userId }).select("_id").lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  return UnavailableDateModel.find({ doctorId: doctor._id }).sort({ date: 1 }).lean();
}

export async function createUnavailableDate(userId: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(400, "An unavailable date object is required.");
  }
  const body = value as Record<string, unknown>;
  const unknown = Object.keys(body).find((key) => key !== "date" && key !== "reason");
  if (unknown) throw new ApiError(400, `Field "${unknown}" is not allowed.`);
  if (typeof body.date !== "string" || !isValidDateString(body.date)) {
    throw new ApiError(400, "A valid date (YYYY-MM-DD) is required.");
  }
  if (body.date < todayInDhaka()) throw new ApiError(400, "Unavailable dates must be today or in the future.");
  if (body.reason !== undefined && (typeof body.reason !== "string" || body.reason.trim().length > 200)) {
    throw new ApiError(400, "Reason must be a string of at most 200 characters.");
  }
  const doctor = await DoctorModel.findOne({ userId }).select("_id userId").lean();
  if (!doctor) throw new ApiError(404, "Doctor profile not found.");
  const bookedAppointment = await AppointmentModel.exists({
    doctorId: doctor._id,
    appointmentDate: body.date,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (bookedAppointment) {
    throw new ApiError(409, "This date has an active appointment and cannot be marked unavailable.");
  }

  const unavailableDate = await UnavailableDateModel.findOneAndUpdate(
    { doctorId: doctor._id, date: body.date },
    {
      $set: {
        doctorUserId: doctor.userId,
        ...(typeof body.reason === "string" && body.reason.trim() ? { reason: body.reason.trim() } : {}),
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true },
  );
  await SlotModel.updateMany(
    { ...doctorSlotMatch(doctor._id), date: body.date, isActive: true, isBooked: false },
    { $set: { isActive: false } },
  );
  await notifyScheduleChange({
    doctorUserId: doctor.userId,
    reference: String(unavailableDate._id),
    message: `${body.date} · Marked unavailable${typeof body.reason === "string" && body.reason.trim() ? ` (${body.reason.trim()})` : ""}`,
    dedupeKey: `unavailable:${String(unavailableDate._id)}:${unavailableDate.updatedAt.getTime()}`,
  });
  return unavailableDate.toObject();
}

export async function deleteUnavailableDate(userId: string, unavailableDateId: string) {
  if (!Types.ObjectId.isValid(unavailableDateId)) throw new ApiError(404, "Unavailable date not found.");
  const date = await UnavailableDateModel.findOne({ _id: unavailableDateId, doctorUserId: userId });
  if (!date) throw new ApiError(404, "Unavailable date not found.");
  const bookedAppointment = await AppointmentModel.exists({
    doctorId: date.doctorId,
    appointmentDate: date.date,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (bookedAppointment) throw new ApiError(409, "The date has an active appointment.");
  await date.deleteOne();
  await notifyScheduleChange({
    doctorUserId: userId,
    reference: String(date._id),
    message: `${date.date} · Unavailable date removed`,
    dedupeKey: `unavailable:${String(date._id)}:removed:${Date.now()}`,
  });
}
