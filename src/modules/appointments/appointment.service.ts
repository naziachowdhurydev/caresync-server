import { Types } from "mongoose";
import { env } from "../../config/env.js";
import { AuthUser } from "../../types/index.js";
import { ApiError } from "../../utils/ApiError.js";
import { isSlotInPast } from "../../utils/dateTime.js";
import { DoctorModel } from "../doctors/doctor.model.js";
import { isSyntheticDoctorUserId } from "../doctors/doctor.service.js";
import { PaymentModel } from "../payments/payment.model.js";
import {
  calculatePaymentAmounts,
  makeBookingReference,
  makeTransactionId,
} from "../payments/payment.utils.js";
import { SlotModel } from "../slots/slot.model.js";
import { UnavailableDateModel } from "../slots/unavailable-date.model.js";
import { PlatformSettingsModel } from "../admin/platform-settings.model.js";
import { UserModel } from "../users/user.model.js";
import { notifyOperator } from "../notifications/notification.service.js";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  AppointmentModel,
  AppointmentStatus,
} from "./appointment.model.js";

export const SLOT_UNAVAILABLE_MESSAGE =
  "This appointment slot is no longer available. Please select another slot.";

interface CreateAppointmentPayload {
  doctorId: string;
  slotId: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  symptoms?: string;
}

function isExpiredPendingAppointment(
  appointment: {
    paymentExpiresAt?: Date | string | null;
    appointmentDate: string;
    startTime: string;
    createdAt?: Date | string;
  },
  now: Date,
): boolean {
  if (isSlotInPast(appointment.appointmentDate, appointment.startTime, now)) {
    return true;
  }
  if (appointment.paymentExpiresAt) {
    const expiresAt = new Date(appointment.paymentExpiresAt).getTime();
    return !Number.isFinite(expiresAt) || expiresAt <= now.getTime();
  }
  // Legacy pending appointments did not have a payment hold timestamp.
  const createdAt = appointment.createdAt ? new Date(appointment.createdAt).getTime() : NaN;
  return Number.isFinite(createdAt) && now.getTime() - createdAt > env.paymentHoldMinutes * 60_000;
}

async function releaseSlotIfUnused(slotId: Types.ObjectId | string, excludeAppointmentId?: Types.ObjectId | string) {
  const activeAppointment = await AppointmentModel.exists({
    slotId,
    ...(excludeAppointmentId ? { _id: { $ne: excludeAppointmentId } } : {}),
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (!activeAppointment) {
    await SlotModel.updateOne({ _id: slotId, isBooked: true }, { $set: { isBooked: false } });
  }
}

/**
 * Cancels unpaid appointments whose payment hold has elapsed and releases their slots.
 * Safe to call concurrently: all state changes are conditional on the pending state.
 */
export async function releaseExpiredHolds(now: Date = new Date()): Promise<void> {
  const pendingAppointments = await AppointmentModel.find({
    status: { $in: ["PENDING_PAYMENT", "PENDING"] },
    paymentStatus: "PENDING",
  })
    .select("_id slotId appointmentDate startTime createdAt paymentExpiresAt status paymentStatus")
    .lean();

  for (const appointment of pendingAppointments) {
    if (!isExpiredPendingAppointment(appointment, now)) continue;

    const result = await AppointmentModel.updateOne(
      {
        _id: appointment._id,
        status: { $in: ["PENDING_PAYMENT", "PENDING"] },
        paymentStatus: "PENDING",
      },
      { $set: { status: "CANCELLED", paymentStatus: "CANCELLED" } },
    );

    if (result.modifiedCount === 0) continue;

    await releaseSlotIfUnused(appointment.slotId, appointment._id);
    await PaymentModel.updateMany(
      { appointmentId: appointment._id, status: "PENDING" },
      { $set: { status: "CANCELLED", cancelledAt: now } },
    );
  }
}

export async function createAppointment(user: AuthUser, payload: CreateAppointmentPayload) {
  const { doctorId, slotId, consultationMode } = payload;
  if (!doctorId || !slotId) {
    throw new ApiError(400, "Doctor and slot are required.");
  }
  if (!Types.ObjectId.isValid(doctorId) || !Types.ObjectId.isValid(slotId)) {
    throw new ApiError(400, "Invalid doctor or slot.");
  }
  if (!["ONLINE", "IN_PERSON"].includes(consultationMode)) {
    throw new ApiError(400, "Invalid consultation mode.");
  }

  let symptoms: string | undefined;
  if (typeof payload.symptoms === "string") {
    const trimmed = payload.symptoms.trim();
    if (trimmed.length > 1000) {
      throw new ApiError(400, "Symptoms must be 1000 characters or less.");
    }
    symptoms = trimmed || undefined;
  }

  const doctor = await DoctorModel.findById(doctorId).lean();
  if (!doctor || doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(404, "Doctor not available.");
  }
  if (!isSyntheticDoctorUserId(doctor.userId)) {
    const doctorAccount = await UserModel.findById(doctor.userId).select("status").lean();
    if (!doctorAccount || doctorAccount.status !== "ACTIVE") {
      throw new ApiError(404, "Doctor not available.");
    }
  }
  if (!doctor.consultationModes.includes(consultationMode)) {
    throw new ApiError(400, "The doctor does not offer this consultation mode.");
  }

  await releaseExpiredHolds();

  const slot = await SlotModel.findById(slotId).lean();
  if (!slot) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }
  if (String(slot.doctorId) !== String(doctor._id)) {
    throw new ApiError(400, "Selected slot does not belong to this doctor.");
  }
  if (!slot.isActive) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }
  if (slot.isBooked) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }
  if (isSlotInPast(slot.date, slot.startTime)) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }
  if (slot.consultationMode !== consultationMode) {
    throw new ApiError(400, "This slot is not available in the selected consultation mode.");
  }
  if (await UnavailableDateModel.exists({ doctorId: doctor._id, date: slot.date })) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }

  const conflictingAppointment = await AppointmentModel.exists({
    doctorId: doctor._id,
    appointmentDate: slot.date,
    startTime: slot.startTime,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (conflictingAppointment) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }

  const platformSettings = await PlatformSettingsModel.findOne({ key: "platform" }).select("serviceFee").lean();
  const amounts = calculatePaymentAmounts(slot.fee, platformSettings?.serviceFee ?? 0);
  if (!Number.isFinite(amounts.totalAmount)) {
    throw new ApiError(400, "Invalid consultation fee.");
  }

  const claimedSlot = await SlotModel.findOneAndUpdate(
    {
      _id: slot._id,
      doctorId: doctor._id,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      isActive: true,
      isBooked: false,
      consultationMode,
    },
    { $set: { isBooked: true } },
    { new: true },
  );
  if (!claimedSlot) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }

  const now = new Date();
  const bookingReference = makeBookingReference();
  const transactionId = makeTransactionId();
  const paymentId = new Types.ObjectId();
  const paymentExpiresAt = new Date(now.getTime() + env.paymentHoldMinutes * 60_000);

  let appointment;
  try {
    appointment = await AppointmentModel.create({
      patientId: user.id,
      patientName: user.name,
      patientEmail: user.email,
      patientImage: user.image ?? undefined,
      doctorId: doctor._id,
      doctorUserId: doctor.userId,
      doctorName: doctor.name,
      departmentName: doctor.departmentName,
      slotId: claimedSlot._id,
      appointmentDate: claimedSlot.date,
      startTime: claimedSlot.startTime,
      endTime: claimedSlot.endTime,
      consultationMode,
      symptoms,
      status: "PENDING_PAYMENT",
      paymentStatus: "PENDING",
      totalAmount: amounts.totalAmount,
      consultationFee: amounts.consultationFee,
      platformFee: amounts.serviceFee,
      doctorEarnings: amounts.consultationFee,
      bookingReference,
      transactionId,
      paymentReference: bookingReference,
      paymentId,
      paymentExpiresAt,
    });
  } catch (error) {
    await releaseSlotIfUnused(claimedSlot._id);
    if ((error as { code?: number }).code === 11000) {
      throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }

  try {
    await PaymentModel.create({
      _id: paymentId,
      appointmentId: appointment._id,
      patientId: user.id,
      doctorId: doctor._id,
      transactionId,
      amount: amounts.totalAmount,
      currency: "BDT",
      status: "PENDING",
      validationStatus: "PENDING",
      gateway: "SSLCOMMERZ",
    });
  } catch (error) {
    await AppointmentModel.deleteOne({ _id: appointment._id });
    await releaseSlotIfUnused(claimedSlot._id);
    throw error;
  }

  await notifyOperator({
    doctorUserId: appointment.doctorUserId,
    category: "APPOINTMENT",
    title: "New appointment request",
    message: `${appointment.patientName} · ${appointment.appointmentDate} ${appointment.startTime}`,
    reference: appointment.bookingReference,
    dedupeKey: `appointment:${String(appointment._id)}:created`,
  });
  return appointment.toObject();
}

export async function getAppointmentById(user: AuthUser, appointmentId: string) {
  if (!Types.ObjectId.isValid(appointmentId)) {
    throw new ApiError(404, "Appointment not found.");
  }
  await releaseExpiredHolds();
  const appointment = await AppointmentModel.findById(appointmentId).lean();
  if (!appointment) {
    throw new ApiError(404, "Appointment not found.");
  }
  const isOwnerPatient = appointment.patientId === user.id;
  const isOwnerDoctor = appointment.doctorUserId === user.id;
  const isAdmin = user.role === "ADMIN";
  if (!isOwnerPatient && !isOwnerDoctor && !isAdmin) {
    throw new ApiError(403, "You do not have access to this appointment.");
  }
  return appointment;
}

export async function listMyAppointments(userId: string) {
  await releaseExpiredHolds();
  return AppointmentModel.find({ patientId: userId }).sort({ createdAt: -1 }).lean();
}

export async function listDoctorAppointments(
  doctorUserId: string,
  filters: { date?: string; status?: AppointmentStatus },
) {
  await releaseExpiredHolds();
  return AppointmentModel.find({
    doctorUserId,
    ...(filters.date ? { appointmentDate: filters.date } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  }).sort({ appointmentDate: 1, startTime: 1 }).lean();
}

export async function listDoctorPatients(params: {
  doctorUserId: string;
  page: number;
  limit: number;
  search?: string;
  status?: AppointmentStatus;
}) {
  const doctor = await DoctorModel.findOne({ userId: params.doctorUserId }).select("_id").lean();
  if (!doctor) {
    return {
      data: [],
      meta: { page: params.page, limit: params.limit, total: 0, totalPages: 0 },
    };
  }

  const filter: Record<string, unknown> = {
    doctorId: doctor._id,
    paymentStatus: "PAID",
  };
  if (params.search) {
    const escaped = params.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const expression = new RegExp(escaped, "i");
    filter.$or = [{ patientName: expression }, { patientEmail: expression }];
  }
  if (params.status) filter.status = params.status;

  const [patientIds, data] = await Promise.all([
    AppointmentModel.distinct("patientId", filter),
    AppointmentModel.aggregate([
      { $match: filter },
      { $sort: { appointmentDate: -1, startTime: -1 } },
      {
        $group: {
          _id: "$patientId",
          name: { $first: "$patientName" },
          email: { $first: "$patientEmail" },
          latestAppointmentDate: { $first: "$appointmentDate" },
          appointmentCount: { $sum: 1 },
          appointments: {
            $push: {
              _id: "$_id",
              bookingReference: "$bookingReference",
              appointmentDate: "$appointmentDate",
              startTime: "$startTime",
              endTime: "$endTime",
              status: "$status",
              consultationMode: "$consultationMode",
              symptoms: "$symptoms",
            },
          },
        },
      },
      {
        $lookup: {
          from: UserModel.collection.name,
          localField: "_id",
          foreignField: "_id",
          as: "patientAccount",
        },
      },
      { $unwind: { path: "$patientAccount", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          name: 1,
          email: 1,
          phone: "$patientAccount.phone",
          latestAppointmentDate: 1,
          appointmentCount: 1,
          appointments: { $slice: ["$appointments", 10] },
        },
      },
      { $sort: { latestAppointmentDate: -1, name: 1 } },
      { $skip: (params.page - 1) * params.limit },
      { $limit: params.limit },
    ]),
  ]);
  return {
    data,
    meta: {
      page: params.page,
      limit: params.limit,
      total: patientIds.length,
      totalPages: Math.ceil(patientIds.length / params.limit),
    },
  };
}

export interface AdminAppointmentFilters {
  page: number;
  limit: number;
  search?: string;
  doctor?: string;
  patient?: string;
  date?: string;
  status?: AppointmentStatus;
  paymentStatus?: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
}

export async function listAllAppointments(filters: AdminAppointmentFilters) {
  await releaseExpiredHolds();
  const query: Record<string, unknown> = {};
  if (filters.doctor) {
    const escaped = filters.doctor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.doctorName = new RegExp(escaped, "i");
  }
  if (filters.patient) {
    const escaped = filters.patient.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    query.$and = [
      ...(Array.isArray(query.$and) ? query.$and : []),
      { $or: [{ patientName: new RegExp(escaped, "i") }, { patientEmail: new RegExp(escaped, "i") }] },
    ];
  }
  if (filters.date) query.appointmentDate = filters.date;
  if (filters.status) query.status = filters.status;
  if (filters.paymentStatus) query.paymentStatus = filters.paymentStatus;
  if (filters.search) {
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const expression = new RegExp(escaped, "i");
    query.$or = [
      { bookingReference: expression },
      { patientName: expression },
      { patientEmail: expression },
      { doctorName: expression },
    ];
  }

  const [items, total] = await Promise.all([
    AppointmentModel.find(query)
      .sort({ createdAt: -1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    AppointmentModel.countDocuments(query),
  ]);
  return {
    items,
    meta: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit),
    },
  };
}

export async function updateAppointmentStatus(params: {
  appointmentId: string;
  actor: AuthUser;
  status: string;
  cancellationReason?: string;
}) {
  const { appointmentId, actor, status, cancellationReason } = params;
  if (!Types.ObjectId.isValid(appointmentId)) {
    throw new ApiError(404, "Appointment not found.");
  }
  const validStatuses: AppointmentStatus[] = ["CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
  if (!validStatuses.includes(status as AppointmentStatus)) {
    throw new ApiError(400, "Invalid appointment status.");
  }
  const nextStatus = status as AppointmentStatus;

  await releaseExpiredHolds();
  const appointment = await AppointmentModel.findById(appointmentId);
  if (!appointment) {
    throw new ApiError(404, "Appointment not found.");
  }

  const isOwnerPatient = appointment.patientId === actor.id;
  const isOwnerDoctor = appointment.doctorUserId === actor.id;
  const isAdmin = actor.role === "ADMIN";

  if (!isOwnerPatient && !isOwnerDoctor && !isAdmin) {
    throw new ApiError(403, "You do not have access to this appointment.");
  }

  if (actor.role === "OPERATOR" && nextStatus === "CONFIRMED") {
    const doctor = await DoctorModel.findOne({ userId: actor.id }).select("verificationStatus").lean();
    if (doctor?.verificationStatus !== "APPROVED") {
      throw new ApiError(403, "Your doctor profile must be approved before accepting appointments.");
    }
  }

  if (nextStatus === "CANCELLED") {
    const reason = cancellationReason?.trim();
    if (actor.role === "OPERATOR" && (!reason || reason.length > 500)) {
      throw new ApiError(400, "A cancellation reason of at most 500 characters is required.");
    }
    if (reason && reason.length > 500) throw new ApiError(400, "Cancellation reason must be 500 characters or less.");
    if (appointment.status === "COMPLETED" || appointment.status === "CANCELLED") {
      throw new ApiError(409, "Appointment cannot be cancelled in its current state.");
    }
    appointment.status = "CANCELLED";
    if (reason) appointment.cancellationReason = reason;
    if (appointment.paymentStatus === "PENDING") {
      appointment.paymentStatus = "CANCELLED";
    }
    await appointment.save();
    await PaymentModel.updateMany(
      { appointmentId: appointment._id, status: "PENDING" },
      { $set: { status: "CANCELLED", cancelledAt: new Date() } },
    );
    await releaseSlotIfUnused(appointment.slotId, appointment._id);
    await notifyOperator({
      doctorUserId: appointment.doctorUserId,
      category: "APPOINTMENT",
      title: "Appointment cancelled",
      message: `${actor.role === "USER" ? "Patient cancelled" : "Appointment cancelled"} · ${appointment.appointmentDate} ${appointment.startTime}`,
      reference: appointment.bookingReference,
      dedupeKey: `appointment:${String(appointment._id)}:status:CANCELLED`,
    });
    return appointment.toObject();
  }

  if (!isOwnerDoctor && !isAdmin) {
    throw new ApiError(403, "Only the assigned doctor or admin can update this status.");
  }

  if (appointment.paymentStatus !== "PAID") {
    throw new ApiError(409, "Only paid appointments can be updated to this status.");
  }

  const allowedTransitions: Record<string, string[]> = {
    PENDING_PAYMENT: [],
    PENDING: ["CONFIRMED", "CANCELLED"],
    CONFIRMED: ["IN_PROGRESS", "CANCELLED"],
    IN_PROGRESS: ["COMPLETED", "CANCELLED"],
    COMPLETED: [],
    CANCELLED: [],
  };

  const allowed = allowedTransitions[appointment.status] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new ApiError(409, `Cannot change status from ${appointment.status} to ${nextStatus}.`);
  }

  appointment.status = nextStatus;
  await appointment.save();
  await notifyOperator({
    doctorUserId: appointment.doctorUserId,
    category: "APPOINTMENT",
    title: "Appointment status updated",
    message: `${appointment.patientName} · ${appointment.appointmentDate} ${appointment.startTime} · ${nextStatus}`,
    reference: appointment.bookingReference,
    dedupeKey: `appointment:${String(appointment._id)}:status:${nextStatus}`,
  });
  return appointment.toObject();
}

export async function markAppointmentArrived(appointmentId: string, actor: AuthUser) {
  if (actor.role !== "OPERATOR") throw new ApiError(403, "Only the assigned doctor can mark arrival.");
  if (!Types.ObjectId.isValid(appointmentId)) throw new ApiError(404, "Appointment not found.");
  const appointment = await AppointmentModel.findById(appointmentId);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (appointment.doctorUserId !== actor.id) {
    throw new ApiError(403, "You can only manage appointments assigned to you.");
  }
  if (appointment.patientArrivedAt) return appointment.toObject();
  if (appointment.status !== "CONFIRMED" || appointment.paymentStatus !== "PAID") {
    throw new ApiError(409, "Only paid confirmed appointments can be marked as arrived.");
  }
  const updated = await AppointmentModel.findOneAndUpdate(
    {
      _id: appointment._id,
      doctorUserId: actor.id,
      status: "CONFIRMED",
      paymentStatus: "PAID",
      patientArrivedAt: { $exists: false },
    },
    { $set: { patientArrivedAt: new Date() } },
    { new: true },
  );
  if (updated) return updated.toObject();
  const current = await AppointmentModel.findById(appointment._id);
  if (current?.doctorUserId === actor.id && current.patientArrivedAt) return current.toObject();
  throw new ApiError(409, "Appointment changed before arrival could be recorded.");
}

export async function updateAdminAppointment(params: {
  appointmentId: string;
  actor: AuthUser;
  slotId?: string;
  status?: string;
  reason?: string;
}) {
  const { appointmentId, actor, slotId, status } = params;
  const reason = params.reason?.trim();
  if (!Types.ObjectId.isValid(appointmentId)) throw new ApiError(400, "Invalid appointment ID.");
  if (status === "CANCELLED" && (!reason || reason.length > 500)) {
    throw new ApiError(400, "A cancellation reason of at most 500 characters is required.");
  }
  if (reason && reason.length > 500) throw new ApiError(400, "Reason must be 500 characters or less.");
  if (status && slotId) throw new ApiError(400, "Update appointment status and schedule separately.");
  if (!status && !slotId) throw new ApiError(400, "An appointment status or new slot is required.");

  await releaseExpiredHolds();
  const appointment = await AppointmentModel.findById(appointmentId);
  if (!appointment) throw new ApiError(404, "Appointment not found.");

  if (status) {
    return updateAppointmentStatus({
      appointmentId,
      actor,
      status,
      ...(reason ? { cancellationReason: reason } : {}),
    });
  }

  if (
    appointment.paymentStatus !== "PAID" ||
    !["PENDING", "CONFIRMED"].includes(appointment.status)
  ) {
    throw new ApiError(409, "Only paid pending or confirmed appointments can be rescheduled.");
  }
  if (typeof slotId !== "string" || !Types.ObjectId.isValid(slotId)) {
    throw new ApiError(400, "Invalid slot ID.");
  }
  if (String(appointment.slotId) === slotId) return appointment.toObject();

  const [doctor, slot] = await Promise.all([
    DoctorModel.findById(appointment.doctorId).lean(),
    SlotModel.findById(slotId).lean(),
  ]);
  if (!doctor || doctor.verificationStatus !== "APPROVED") {
    throw new ApiError(409, "The assigned doctor is not currently available.");
  }
  if (!isSyntheticDoctorUserId(doctor.userId)) {
    const doctorAccount = await UserModel.findById(doctor.userId).select("status").lean();
    if (!doctorAccount || doctorAccount.status !== "ACTIVE") {
      throw new ApiError(409, "The assigned doctor is not currently available.");
    }
  }
  if (
    !slot ||
    String(slot.doctorId) !== String(appointment.doctorId) ||
    !slot.isActive ||
    slot.isBooked ||
    isSlotInPast(slot.date, slot.startTime) ||
    !doctor.consultationModes.includes(slot.consultationMode)
  ) {
    throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
  }
  const occupied = await AppointmentModel.exists({
    _id: { $ne: appointment._id },
    doctorId: appointment.doctorId,
    appointmentDate: slot.date,
    startTime: slot.startTime,
    status: { $in: ACTIVE_APPOINTMENT_STATUSES },
  });
  if (occupied) throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);

  const claimedSlot = await SlotModel.findOneAndUpdate(
    { _id: slot._id, doctorId: appointment.doctorId, isActive: true, isBooked: false },
    { $set: { isBooked: true } },
    { new: true },
  );
  if (!claimedSlot) throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);

  const originalSlotId = appointment.slotId;
  let updated;
  try {
    updated = await AppointmentModel.findOneAndUpdate(
      {
        _id: appointment._id,
        slotId: originalSlotId,
        status: { $in: ["PENDING", "CONFIRMED"] },
        paymentStatus: "PAID",
      },
      {
        $set: {
          slotId: claimedSlot._id,
          appointmentDate: claimedSlot.date,
          startTime: claimedSlot.startTime,
          endTime: claimedSlot.endTime,
          consultationMode: claimedSlot.consultationMode,
        },
      },
      { new: true, runValidators: true },
    );
  } catch (error) {
    await releaseSlotIfUnused(claimedSlot._id);
    if ((error as { code?: number }).code === 11000) {
      throw new ApiError(409, SLOT_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }
  if (!updated) {
    await releaseSlotIfUnused(claimedSlot._id);
    throw new ApiError(409, "The appointment changed while it was being rescheduled. Refresh and try again.");
  }
  await releaseSlotIfUnused(originalSlotId, appointment._id);
  return updated.toObject();
}
