import { Router } from "express";
import crypto from "crypto";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { asyncHandler } from "../../utils/asyncHandler";
import { sendResponse } from "../../utils/sendResponse";
import { AuthenticatedRequest } from "../../types";
import { ApiError } from "../../utils/ApiError";
import { AppointmentModel } from "../appointments/appointment.model";
import { PaymentModel } from "./payment.model";
import { env } from "../../config/env";
import SSLCommerzPayment from "sslcommerz-lts";

export const paymentRouter = Router();

function makeTransactionId() {
  return `CS-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

paymentRouter.post(
  "/initiate",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { appointmentId } = req.body as { appointmentId?: string };
    if (!appointmentId) throw new ApiError(400, "Appointment ID is required.");

    const appointment = await AppointmentModel.findById(appointmentId);
    if (!appointment) throw new ApiError(404, "Appointment not found.");
    if (appointment.patientId !== req.user!.id) throw new ApiError(403, "Not allowed.");
    if (appointment.status === "CANCELLED") throw new ApiError(409, "Cancelled appointments cannot be paid.");
    if (appointment.paymentStatus === "PAID") throw new ApiError(409, "Appointment is already paid.");

    const transactionId = appointment.transactionId || makeTransactionId();
    appointment.transactionId = transactionId;
    await appointment.save();

    const payment = await PaymentModel.findOneAndUpdate(
      { appointmentId: appointment._id },
      {
        $set: {
          appointmentId: appointment._id,
          patientId: appointment.patientId,
          doctorId: appointment.doctorId,
          transactionId,
          amount: appointment.totalAmount,
          currency: "BDT",
          status: "PENDING",
          gateway: "SSLCOMMERZ",
        },
      },
      { upsert: true, new: true },
    );

    if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
      throw new ApiError(503, "SSLCommerz is not configured on the server.");
    }

    const sslCommerz = new SSLCommerzPayment(
      env.sslcommerzStoreId,
      env.sslcommerzStorePassword,
      env.sslcommerzIsLive,
    );
    const gatewayJson = await sslCommerz.init({
      total_amount: String(appointment.totalAmount),
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${env.betterAuthUrl}/api/payments/success`,
      fail_url: `${env.betterAuthUrl}/api/payments/fail`,
      cancel_url: `${env.betterAuthUrl}/api/payments/cancel`,
      ipn_url: `${env.betterAuthUrl}/api/payments/ipn`,
      cus_name: appointment.patientName,
      cus_email: appointment.patientEmail,
      cus_add1: "CareSync",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: "01700000000",
      shipping_method: "NO",
      product_name: "Doctor Consultation",
      product_category: "Healthcare",
      product_profile: "general",
    });
    if (gatewayJson.status !== "SUCCESS" || !gatewayJson.GatewayPageURL) {
      throw new ApiError(502, "Failed to initialize SSLCommerz payment session.");
    }

    payment.gatewaySessionKey = gatewayJson.sessionkey;
    await payment.save();

    sendResponse({
      res,
      statusCode: 200,
      message: "Payment session created successfully",
      data: { gatewayUrl: gatewayJson.GatewayPageURL, transactionId, paymentId: String(payment._id), mode: "SSLCOMMERZ" },
    });
  }),
);

async function markPayment(reqBody: unknown, status: "PAID" | "FAILED" | "CANCELLED") {
  const body = (reqBody ?? {}) as Record<string, string>;
  const tranId = body.tran_id || body.transactionId;
  if (!tranId) throw new ApiError(400, "Transaction ID missing.");

  const payment = await PaymentModel.findOne({ transactionId: tranId });
  if (!payment) throw new ApiError(404, "Payment record not found.");

  // Verify basic amount match when provided by gateway.
  if (body.amount && Number(body.amount) !== payment.amount) {
    throw new ApiError(400, "Payment amount mismatch.");
  }

  if (status === "PAID" && payment.status === "PAID") {
    const existingAppointment = await AppointmentModel.findById(payment.appointmentId);
    return { payment, appointment: existingAppointment };
  }
  if (payment.status === "PAID" && status !== "PAID") {
    const existingAppointment = await AppointmentModel.findById(payment.appointmentId);
    return { payment, appointment: existingAppointment };
  }

  payment.status = status;
  if (status === "PAID") {
    payment.paidAt = new Date();
    payment.gatewayPaymentId = body.val_id || body.bank_tran_id;
  }
  await payment.save();

  const appointment = await AppointmentModel.findById(payment.appointmentId);
  if (appointment) {
    appointment.paymentStatus = status;
    if (status === "PAID") appointment.status = "CONFIRMED";
    if (status === "CANCELLED") appointment.status = "CANCELLED";
    appointment.transactionId = tranId;
    await appointment.save();
  }

  return { payment, appointment };
}

async function verifySslCommerzPayment(payment: { transactionId: string; amount: number }, valId: string) {
  if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
    throw new ApiError(400, "SSLCommerz credentials are not configured.");
  }

  const sslCommerz = new SSLCommerzPayment(
    env.sslcommerzStoreId,
    env.sslcommerzStorePassword,
    env.sslcommerzIsLive,
  );
  const result = await sslCommerz.validate({ val_id: valId });

  if (
    result.status !== "VALID" &&
    result.status !== "VALIDATED"
  ) {
    throw new ApiError(400, "SSLCommerz payment validation failed.");
  }
  if (result.tran_id !== payment.transactionId) {
    throw new ApiError(400, "SSLCommerz transaction ID mismatch.");
  }
  if (Number(result.amount) !== payment.amount) {
    throw new ApiError(400, "SSLCommerz payment amount mismatch.");
  }
  if (result.currency && result.currency !== "BDT") {
    throw new ApiError(400, "SSLCommerz payment currency mismatch.");
  }
}

paymentRouter.post(
  "/success",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const valId = body.val_id;
    if (valId) {
      const payment = await PaymentModel.findOne({ transactionId: body.tran_id });
      if (!payment) throw new ApiError(404, "Payment record not found.");
      await verifySslCommerzPayment(payment, valId);
    } else if (env.sslcommerzStoreId && env.sslcommerzStorePassword) {
      throw new ApiError(400, "SSLCommerz validation ID is missing.");
    }
    const { payment } = await markPayment(req.body, "PAID");
    res.redirect(`${env.clientUrl}/payment/success?transactionId=${encodeURIComponent(payment.transactionId)}`);
  }),
);

paymentRouter.post(
  "/fail",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const tranId = body.tran_id || body.transactionId || "";
    if (tranId) await markPayment(req.body, "FAILED").catch(() => undefined);
    res.redirect(`${env.clientUrl}/payment/fail?transactionId=${encodeURIComponent(tranId)}`);
  }),
);

paymentRouter.post(
  "/cancel",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const tranId = body.tran_id || body.transactionId || "";
    if (tranId) await markPayment(req.body, "CANCELLED").catch(() => undefined);
    res.redirect(`${env.clientUrl}/payment/cancel?transactionId=${encodeURIComponent(tranId)}`);
  }),
);

paymentRouter.post(
  "/ipn",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const transactionId = body.tran_id || body.transactionId;
    const valId = body.val_id;
    if (!transactionId) throw new ApiError(400, "Transaction ID missing.");
    if (!valId) throw new ApiError(400, "SSLCommerz validation ID missing.");

    const payment = await PaymentModel.findOne({ transactionId });
    if (!payment) throw new ApiError(404, "Payment record not found.");
    await verifySslCommerzPayment(payment, valId);
    await markPayment(req.body, "PAID");
    sendResponse({ res, statusCode: 200, message: "SSLCommerz IPN processed successfully.", data: { transactionId } });
  }),
);

paymentRouter.get(
  "/history",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await PaymentModel.find({ patientId: req.user!.id }).sort({ createdAt: -1 }).lean();
    sendResponse({ res, statusCode: 200, message: "Payment history retrieved successfully", data });
  }),
);
