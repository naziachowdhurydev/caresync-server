import { HydratedDocument, Types } from "mongoose";
import SSLCommerzPayment from "sslcommerz-lts";
import { env, isLocalhostUrl, isProduction } from "../../config/env.js";
import { AuthUser } from "../../types/index.js";
import { ApiError } from "../../utils/ApiError.js";
import { AppointmentModel } from "../appointments/appointment.model.js";
import { releaseExpiredHolds } from "../appointments/appointment.service.js";
import { SlotModel } from "../slots/slot.model.js";
import { notifyOperator } from "../notifications/notification.service.js";
import { PaymentDocument, PaymentModel } from "./payment.model.js";
import {
  makeTransactionId,
  sanitizeGatewayDetailsForLog,
} from "./payment.utils.js";

const GATEWAY_RESPONSE_KEYS = [
  "status",
  "status_code",
  "tran_id",
  "val_id",
  "amount",
  "currency",
  "bank_tran_id",
  "card_type",
  "card_brand",
  "risk_level",
  "risk_title",
  "failedreason",
  "APIConnected",
] as const;

type JsonRecord = Record<string, unknown>;

let sslCommerzClient: SSLCommerzPayment | null = null;

function asRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as JsonRecord;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function sanitizeGatewayDetails(value: unknown): JsonRecord {
  const record = asRecord(value);
  if (!record) return {};
  const sanitized: JsonRecord = {};
  for (const key of GATEWAY_RESPONSE_KEYS) {
    const raw = record[key];
    if (typeof raw === "string") {
      sanitized[key] = raw.slice(0, 300);
    } else if (typeof raw === "number" || typeof raw === "boolean") {
      sanitized[key] = raw;
    }
  }
  return sanitized;
}

function assertGatewayConfigured(): void {
  if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
    throw new ApiError(
      503,
      "Online payment is currently unavailable because SSLCommerz is not configured on the server.",
    );
  }
}

export function initializePaymentService(): boolean {
  if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
    sslCommerzClient = null;
    return false;
  }
  sslCommerzClient = new SSLCommerzPayment(
    env.sslcommerzStoreId,
    env.sslcommerzStorePassword,
    env.sslcommerzIsLive,
  );
  return true;
}

function getGatewayClient(): SSLCommerzPayment {
  assertGatewayConfigured();
  return sslCommerzClient ?? (sslCommerzClient = new SSLCommerzPayment(
    env.sslcommerzStoreId,
    env.sslcommerzStorePassword,
    env.sslcommerzIsLive,
  ));
}

function getPaymentCallbackBaseUrl(): string {
  const baseUrl = env.serverUrl;
  if (isProduction && (isLocalhostUrl(baseUrl) || !baseUrl.startsWith("https://"))) {
    throw new ApiError(
      503,
      "Online payment is currently unavailable because the payment callback URL is not configured for production.",
    );
  }
  return baseUrl;
}

function assertPaymentRedirectConfigured(): void {
  if (!env.clientUrl) {
    throw new ApiError(
      503,
      "Online payment is currently unavailable because the frontend redirect URL is not configured.",
    );
  }
}

function amountsMatch(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 0.01;
}

async function validateWithSslCommerz(valId: string): Promise<JsonRecord> {
  assertGatewayConfigured();
  const baseUrl = env.sslcommerzIsLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
  const params = new URLSearchParams({
    val_id: valId,
    store_id: env.sslcommerzStoreId,
    store_passwd: env.sslcommerzStorePassword,
    v: "1",
    format: "json",
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/validator/api/validationserverAPI.php?${params.toString()}`,
      {
        method: "GET",
        signal: controller.signal,
        cache: "no-store",
      },
    );
  } catch {
    throw new ApiError(502, "Unable to verify the payment with SSLCommerz. Please try again.");
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new ApiError(502, "Unable to verify the payment with SSLCommerz. Please try again.");
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(502, "SSLCommerz returned an invalid verification response.");
  }
  const record = asRecord(json);
  if (!record) {
    throw new ApiError(502, "SSLCommerz returned an invalid verification response.");
  }
  return record;
}

export async function verifySslCommerzPayment(
  payment: HydratedDocument<PaymentDocument>,
  valId: string,
  callbackBody: JsonRecord,
): Promise<JsonRecord> {
  if (!valId || !valId.trim()) {
    throw new ApiError(400, "Payment validation ID is missing.");
  }

  const record = await validateWithSslCommerz(valId);
  const status = asString(record.status).toUpperCase();
  if (status !== "VALID" && status !== "VALIDATED") {
    throw new ApiError(400, "SSLCommerz payment validation was not successful.");
  }

  const verifiedTranId = asString(record.tran_id);
  if (!verifiedTranId || verifiedTranId !== payment.transactionId) {
    throw new ApiError(400, "SSLCommerz transaction ID mismatch.");
  }

  const verifiedValId = asString(record.val_id);
  if (!verifiedValId || verifiedValId !== valId) {
    throw new ApiError(400, "SSLCommerz validation ID mismatch.");
  }

  const verifiedAppointmentId = asString(record.value_a);
  if (verifiedAppointmentId !== String(payment.appointmentId)) {
    throw new ApiError(400, "SSLCommerz appointment reference mismatch.");
  }
  const verifiedPaymentId = asString(record.value_d);
  if (verifiedPaymentId !== String(payment._id)) {
    throw new ApiError(400, "SSLCommerz payment reference mismatch.");
  }

  if (record.amount === undefined || record.amount === null) {
    throw new ApiError(400, "SSLCommerz verification response did not include an amount.");
  }
  const verifiedAmount = Number(record.amount);
  if (!amountsMatch(verifiedAmount, payment.amount)) {
    throw new ApiError(400, "SSLCommerz payment amount mismatch.");
  }

  const currency = asString(record.currency).toUpperCase();
  if (!currency) {
    throw new ApiError(400, "SSLCommerz verification response did not include a currency.");
  }
  if (currency !== payment.currency.toUpperCase()) {
    throw new ApiError(400, "SSLCommerz payment currency mismatch.");
  }

  const callbackAmountRaw = callbackBody.amount;
  if (callbackAmountRaw !== undefined && callbackAmountRaw !== null && String(callbackAmountRaw).trim() !== "") {
    if (!amountsMatch(Number(callbackAmountRaw), payment.amount)) {
      throw new ApiError(400, "SSLCommerz payment amount mismatch.");
    }
  }

  const callbackTranId = asString(callbackBody.tran_id);
  if (callbackTranId && callbackTranId !== payment.transactionId) {
    throw new ApiError(400, "SSLCommerz transaction ID mismatch.");
  }

  return record;
}

export async function markPaymentPaid(
  payment: HydratedDocument<PaymentDocument>,
  validationRecord: JsonRecord,
  callbackBody: JsonRecord,
) {
  const now = new Date();
  // Release appointments whose payment hold has already elapsed before confirming anything.
  await releaseExpiredHolds(now);

  const appointment = await AppointmentModel.findById(payment.appointmentId);
  if (!appointment) {
    throw new ApiError(404, "Appointment not found.");
  }
  if (
    appointment.patientId !== payment.patientId ||
    String(appointment.doctorId) !== String(payment.doctorId)
  ) {
    throw new ApiError(403, "Payment does not match the appointment.");
  }
  if (
    appointment.status === "CANCELLED" ||
    appointment.paymentStatus === "CANCELLED" ||
    appointment.paymentStatus === "REFUNDED"
  ) {
    throw new ApiError(409, "This appointment is no longer eligible for payment.");
  }
  if (
    appointment.paymentStatus === "PAID" &&
    appointment.paymentId &&
    String(appointment.paymentId) !== String(payment._id)
  ) {
    throw new ApiError(409, "This appointment has already been paid.");
  }
  const holdExpiredAt = appointment.paymentExpiresAt
    ? new Date(appointment.paymentExpiresAt).getTime()
    : appointment.createdAt.getTime() + env.paymentHoldMinutes * 60_000;
  if (
    appointment.paymentStatus !== "PAID" &&
    (!Number.isFinite(holdExpiredAt) || holdExpiredAt <= now.getTime())
  ) {
    throw new ApiError(409, "Your payment hold has expired. Please select another slot.");
  }

  const valId =
    asString(callbackBody.val_id) || asString(validationRecord.val_id) || undefined;
  const bankTranId =
    asString(callbackBody.bank_tran_id) ||
    asString(validationRecord.bank_tran_id) ||
    undefined;
  const gatewayResponse = sanitizeGatewayDetails(validationRecord);

  const updatedPayment = await PaymentModel.findOneAndUpdate(
    { _id: payment._id, status: "PENDING" },
    {
      $set: {
        status: "PAID",
        validationStatus: "VALID",
        gatewayPaymentId: valId,
        gatewayReference: bankTranId,
        gatewayResponse,
        paidAt: now,
      },
    },
    { new: true },
  );

  const paidPayment = updatedPayment ?? (await PaymentModel.findById(payment._id));
  if (!paidPayment) {
    throw new ApiError(404, "Payment record not found.");
  }
  if (paidPayment.status === "REFUNDED") {
    throw new ApiError(409, "Refunded payments cannot be marked as paid.");
  }
  if (paidPayment.status === "PAID" && paidPayment.validationStatus !== "VALID") {
    throw new ApiError(409, "Payment has no valid gateway verification.");
  }
  if (paidPayment.status !== "PAID") {
    throw new ApiError(409, "Payment is no longer awaiting completion.");
  }

  await PaymentModel.updateMany(
    {
      appointmentId: paidPayment.appointmentId,
      _id: { $ne: paidPayment._id },
      status: "PENDING",
    },
    { $set: { status: "CANCELLED", cancelledAt: now } },
  );

  const holdCutoff = new Date(now.getTime() - env.paymentHoldMinutes * 60_000);
  const updatedAppointment = await AppointmentModel.findOneAndUpdate(
    {
      _id: paidPayment.appointmentId,
      patientId: paidPayment.patientId,
      doctorId: paidPayment.doctorId,
      status: { $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED"] },
      $or: [
        { paymentStatus: "PAID" },
        { paymentExpiresAt: { $gt: now } },
        {
          paymentExpiresAt: { $exists: false },
          createdAt: { $gt: holdCutoff },
        },
      ],
    },
    [
      {
        $set: {
          paymentStatus: "PAID",
          status: {
            $cond: [
              { $in: ["$status", ["PENDING_PAYMENT", "PENDING"]] },
              "CONFIRMED",
              "$status",
            ],
          },
          transactionId: paidPayment.transactionId,
          paymentId: paidPayment._id,
          paymentReference: {
            $ifNull: ["$bookingReference", paidPayment.transactionId],
          },
        },
      },
      { $unset: "paymentExpiresAt" },
    ],
    { new: true },
  );

  if (!updatedAppointment) {
    if (updatedPayment) {
      // Appointment was cancelled or its hold lapsed concurrently; never confirm it.
      await PaymentModel.updateOne(
        { _id: paidPayment._id, status: "PAID" },
        { $set: { status: "CANCELLED", cancelledAt: now, validationStatus: "VALID" } },
      );
    }
    throw new ApiError(409, "This appointment is no longer eligible for payment.");
  }

  if (
    updatedAppointment.status === "CONFIRMED" ||
    updatedAppointment.status === "IN_PROGRESS" ||
    updatedAppointment.status === "COMPLETED"
  ) {
    await SlotModel.updateOne(
      { _id: updatedAppointment.slotId, isActive: true },
      { $set: { isBooked: true } },
    );
  }

  if (updatedPayment) {
    await notifyOperator({
      doctorUserId: updatedAppointment.doctorUserId,
      category: "PAYMENT",
      title: "Appointment payment verified",
      message: `${updatedAppointment.bookingReference ?? updatedAppointment.doctorName} · BDT ${paidPayment.amount}`,
      reference: paidPayment.transactionId,
      dedupeKey: `payment:${String(paidPayment._id)}:PAID`,
    });
  }

  return { payment: paidPayment, appointment: updatedAppointment };
}

export async function initiatePayment(user: AuthUser, rawAppointmentId: unknown) {
  if (typeof rawAppointmentId !== "string" || !Types.ObjectId.isValid(rawAppointmentId)) {
    throw new ApiError(400, "A valid appointment ID is required.");
  }

  const initialAppointment = await AppointmentModel.findById(rawAppointmentId);
  if (!initialAppointment) {
    throw new ApiError(404, "Appointment not found.");
  }
  if (initialAppointment.patientId !== user.id) {
    throw new ApiError(403, "You do not have access to this appointment.");
  }
  if (initialAppointment.paymentStatus === "PAID") {
    throw new ApiError(409, "This appointment has already been paid.");
  }
  if (initialAppointment.status === "CANCELLED") {
    throw new ApiError(409, "Cancelled appointments cannot be paid.");
  }
  if (!["PENDING_PAYMENT", "PENDING"].includes(initialAppointment.status)) {
    throw new ApiError(409, "This appointment is not awaiting payment.");
  }

  const now = Date.now();
  if (
    initialAppointment.paymentExpiresAt &&
    new Date(initialAppointment.paymentExpiresAt).getTime() <= now
  ) {
    await releaseExpiredHolds();
    throw new ApiError(409, "Your payment hold has expired. Please select another slot.");
  }
  await releaseExpiredHolds();

  const appointment = await AppointmentModel.findById(rawAppointmentId);
  if (!appointment) {
    throw new ApiError(404, "Appointment not found.");
  }
  if (appointment.status === "CANCELLED" || appointment.paymentStatus === "CANCELLED") {
    throw new ApiError(409, "This appointment is no longer awaiting payment. Please select another slot.");
  }
  if (appointment.paymentStatus === "PAID") {
    throw new ApiError(409, "This appointment has already been paid.");
  }

  assertGatewayConfigured();
  assertPaymentRedirectConfigured();
  const callbackBaseUrl = getPaymentCallbackBaseUrl();

  const payableAmount = Number(appointment.totalAmount);
  if (!Number.isFinite(payableAmount) || payableAmount < 0) {
    throw new ApiError(400, "The appointment has an invalid payable amount.");
  }

  let payment = await PaymentModel.findOne({
    appointmentId: appointment._id,
    status: "PENDING",
  });

  if (!payment) {
    try {
      payment = await PaymentModel.create({
        _id: new Types.ObjectId(),
        appointmentId: appointment._id,
        patientId: appointment.patientId,
        doctorId: appointment.doctorId,
        transactionId: makeTransactionId(),
        amount: payableAmount,
        currency: "BDT",
        status: "PENDING",
        validationStatus: "PENDING",
        gateway: "SSLCOMMERZ",
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        payment = await PaymentModel.findOne({
          appointmentId: appointment._id,
          status: "PENDING",
        });
      }
      if (!payment) throw error;
    }
  }

  if (!payment) {
    throw new ApiError(409, "A payment session is already being created. Please try again shortly.");
  }

  if (payment.gatewayUrl) {
    if (payment.amount !== payableAmount) {
      throw new ApiError(409, "The appointment amount changed. Please contact support before paying.");
    }
    return {
      gatewayUrl: payment.gatewayUrl,
      transactionId: payment.transactionId,
      paymentId: String(payment._id),
      appointmentId: String(appointment._id),
      bookingReference: appointment.bookingReference ?? null,
      amount: payment.amount,
      currency: payment.currency,
      expiresAt: appointment.paymentExpiresAt?.toISOString() ?? null,
      mode: "SSLCOMMERZ",
    };
  }

  if (payment.amount !== payableAmount) {
    throw new ApiError(409, "The appointment amount does not match its pending payment. Please contact support.");
  }

  const claimTime = new Date();
  const claimedPayment = await PaymentModel.findOneAndUpdate(
    {
      _id: payment._id,
      status: "PENDING",
      $and: [
        {
          $or: [
            { initiationLeaseUntil: { $exists: false } },
            { initiationLeaseUntil: { $lte: claimTime } },
          ],
        },
        {
          $or: [{ gatewayUrl: { $exists: false } }, { gatewayUrl: "" }],
        },
      ],
    },
    { $set: { initiationLeaseUntil: new Date(claimTime.getTime() + 60_000) } },
    { new: true },
  );
  if (!claimedPayment) {
    throw new ApiError(409, "A payment session is already being created. Please try again shortly.");
  }
  payment = claimedPayment;

  if (
    appointment.transactionId !== payment.transactionId ||
    String(appointment.paymentId ?? "") !== String(payment._id)
  ) {
    appointment.transactionId = payment.transactionId;
    appointment.paymentId = payment._id as Types.ObjectId;
    appointment.paymentReference = appointment.bookingReference ?? payment.transactionId;
    await appointment.save();
  }

  const gateway = getGatewayClient();
  let gatewayJson: unknown;
  try {
    gatewayJson = await gateway.init({
      total_amount: payableAmount.toFixed(2),
      currency: payment.currency,
      tran_id: payment.transactionId,
      success_url: `${callbackBaseUrl}/api/payments/success`,
      fail_url: `${callbackBaseUrl}/api/payments/fail`,
      cancel_url: `${callbackBaseUrl}/api/payments/cancel`,
      ipn_url: `${callbackBaseUrl}/api/payments/ipn`,
      productcategory: "Healthcare",
      product_category: "Healthcare",
      product_name: "Doctor Consultation",
      product_profile: "general",
      emi_option: 0,
      cus_name: appointment.patientName || user.name || "Patient",
      cus_email: appointment.patientEmail || user.email,
      cus_add1: "CareSync",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: user.phone?.trim() || "01000000000",
      shipping_method: "NO",
      num_of_item: 1,
      value_a: String(appointment._id),
      value_b: user.id,
      value_d: String(payment._id),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gateway request failed";
    console.error(
      `SSLCommerz session initialization failed: ${sanitizeGatewayDetailsForLog(message)}`,
    );
    payment.status = "FAILED";
    payment.failedAt = new Date();
    payment.gatewayResponse = { error: "Gateway request failed" };
    payment.initiationLeaseUntil = undefined;
    await payment.save();
    throw new ApiError(502, "Could not start the payment session. Please try again.");
  }

  const gatewayRecord = asRecord(gatewayJson);
  if (
    !gatewayRecord ||
    gatewayJson instanceof Error ||
    gatewayRecord.status !== "SUCCESS" ||
    typeof gatewayRecord.GatewayPageURL !== "string" ||
    !gatewayRecord.GatewayPageURL
  ) {
    const failureDetail = asString(gatewayRecord?.failedreason) || asString(gatewayRecord?.status);
    if (failureDetail) {
      console.error(
        `SSLCommerz session rejected: ${sanitizeGatewayDetailsForLog(failureDetail)}`,
      );
    }
    payment.status = "FAILED";
    payment.failedAt = new Date();
    payment.gatewayResponse = sanitizeGatewayDetails(gatewayRecord);
    payment.initiationLeaseUntil = undefined;
    await payment.save();
    throw new ApiError(
      502,
      "Could not start the SSLCommerz payment session. Please try again or contact support.",
    );
  }

  payment.status = "PENDING";
  payment.validationStatus = "PENDING";
  payment.gatewaySessionKey =
    typeof gatewayRecord.sessionkey === "string" ? gatewayRecord.sessionkey : undefined;
  payment.gatewayUrl = gatewayRecord.GatewayPageURL;
  payment.gatewayResponse = sanitizeGatewayDetails(gatewayRecord);
  payment.initiationLeaseUntil = undefined;
  await payment.save();

  return {
    gatewayUrl: payment.gatewayUrl,
    transactionId: payment.transactionId,
    paymentId: String(payment._id),
    appointmentId: String(appointment._id),
    bookingReference: appointment.bookingReference ?? null,
    amount: payment.amount,
    currency: payment.currency,
    expiresAt: appointment.paymentExpiresAt?.toISOString() ?? null,
    mode: "SSLCOMMERZ",
  };
}

export async function markPaymentFailedOrCancelled(
  transactionId: string,
  status: "FAILED" | "CANCELLED",
  body: JsonRecord,
) {
  if (!transactionId) return null;
  const now = new Date();
  const update: Record<string, unknown> = {
    status,
    gatewayResponse: sanitizeGatewayDetails(body),
  };
  if (status === "FAILED") {
    update.failedAt = now;
  } else {
    update.cancelledAt = now;
  }

  const updated = await PaymentModel.findOneAndUpdate(
    { transactionId, status: "PENDING" },
    { $set: update },
    { new: true },
  );
  if (updated) {
    const appointment = await AppointmentModel.findById(updated.appointmentId)
      .select("doctorUserId bookingReference doctorName")
      .lean();
    if (appointment) {
      await notifyOperator({
        doctorUserId: appointment.doctorUserId,
        category: "PAYMENT",
        title: `Appointment payment ${status.toLowerCase()}`,
        message: `${appointment.bookingReference ?? appointment.doctorName} · BDT ${updated.amount}`,
        reference: updated.transactionId,
        dedupeKey: `payment:${String(updated._id)}:${status}`,
      });
    }
    return updated;
  }
  return PaymentModel.findOne({ transactionId });
}

export async function getPaymentStatus(user: AuthUser, transactionId: string) {
  if (!transactionId || typeof transactionId !== "string") {
    throw new ApiError(400, "Transaction ID is required.");
  }
  const payment = await PaymentModel.findOne({ transactionId }).lean();
  if (!payment) {
    throw new ApiError(404, "Payment not found.");
  }
  const appointment = await AppointmentModel.findById(payment.appointmentId)
    .select(
      "patientId doctorUserId status paymentStatus bookingReference appointmentDate startTime endTime doctorName departmentName consultationMode totalAmount transactionId",
    )
    .lean();

  const isOwnerPatient = payment.patientId === user.id;
  const isOwnerDoctor = appointment?.doctorUserId === user.id;
  if (!isOwnerPatient && !isOwnerDoctor && user.role !== "ADMIN") {
    throw new ApiError(403, "You do not have access to this payment.");
  }

  return {
    transactionId: payment.transactionId,
    status: payment.status,
    validationStatus: payment.validationStatus,
    amount: payment.amount,
    currency: payment.currency,
    gateway: payment.gateway,
    appointmentId: String(payment.appointmentId),
    paidAt: payment.paidAt ?? null,
    failedAt: payment.failedAt ?? null,
    cancelledAt: payment.cancelledAt ?? null,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    appointment: appointment
      ? {
          _id: appointment._id,
          status: appointment.status,
          paymentStatus: appointment.paymentStatus,
          bookingReference: appointment.bookingReference ?? null,
          appointmentDate: appointment.appointmentDate,
          startTime: appointment.startTime,
          endTime: appointment.endTime,
          doctorName: appointment.doctorName,
          departmentName: appointment.departmentName,
          consultationMode: appointment.consultationMode,
          totalAmount: appointment.totalAmount,
        }
      : null,
  };
}

export async function listPaymentHistory(userId: string) {
  return PaymentModel.find({ patientId: userId })
    .sort({ createdAt: -1 })
    .select("-gatewaySessionKey -gatewayResponse")
    .lean();
}
