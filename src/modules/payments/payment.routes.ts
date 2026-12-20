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
          gateway: env.sslcommerzStoreId && env.sslcommerzStorePassword ? "SSLCOMMERZ" : "DEMO",
        },
      },
      { upsert: true, new: true },
    );

    // Demo/sandbox fallback when SSLCommerz credentials are not configured.
    if (!env.sslcommerzStoreId || !env.sslcommerzStorePassword) {
      const gatewayUrl = `${env.clientUrl}/payment/demo?transactionId=${encodeURIComponent(transactionId)}&appointmentId=${encodeURIComponent(String(appointment._id))}`;
      sendResponse({
        res,
        statusCode: 200,
        message: "Demo payment session created (SSLCommerz credentials not configured).",
        data: { gatewayUrl, transactionId, paymentId: String(payment._id), mode: "DEMO" },
      });
      return;
    }

    // SSLCommerz sandbox/live init (server-side). Redirect URLs point to backend callbacks.
    const baseUrl = env.sslcommerzIsLive
      ? "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
      : "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";

    const body = new URLSearchParams({
      store_id: env.sslcommerzStoreId,
      store_passwd: env.sslcommerzStorePassword,
      total_amount: String(appointment.totalAmount),
      currency: "BDT",
      tran_id: transactionId,
      success_url: `${env.betterAuthUrl}/api/payments/success`,
      fail_url: `${env.betterAuthUrl}/api/payments/fail`,
      cancel_url: `${env.betterAuthUrl}/api/payments/cancel`,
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

    const gatewayRes = await fetch(baseUrl, { method: "POST", body });
    const gatewayJson = (await gatewayRes.json()) as { status?: string; GatewayPageURL?: string; sessionkey?: string };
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

  const baseUrl = env.sslcommerzIsLive
    ? "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php"
    : "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";
  const params = new URLSearchParams({
    val_id: valId,
    store_id: env.sslcommerzStoreId,
    store_passwd: env.sslcommerzStorePassword,
    format: "json",
  });

  const response = await fetch(`${baseUrl}?${params.toString()}`);
  const result = await response.json() as {
    status?: string;
    tran_id?: string;
    amount?: string;
    currency?: string;
  };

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
    res.redirect(`${env.clientUrl}/dashboard/patient?payment=success&transactionId=${encodeURIComponent(payment.transactionId)}`);
  }),
);

paymentRouter.post(
  "/fail",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const tranId = body.tran_id || body.transactionId || "";
    if (tranId) await markPayment(req.body, "FAILED").catch(() => undefined);
    res.redirect(`${env.clientUrl}/dashboard/patient?payment=failed&transactionId=${encodeURIComponent(tranId)}`);
  }),
);

paymentRouter.post(
  "/cancel",
  asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, string>;
    const tranId = body.tran_id || body.transactionId || "";
    if (tranId) await markPayment(req.body, "CANCELLED").catch(() => undefined);
    res.redirect(`${env.clientUrl}/dashboard/patient?payment=cancelled&transactionId=${encodeURIComponent(tranId)}`);
  }),
);

// Demo-mode completion endpoint (server verifies pending record before marking paid).
paymentRouter.post(
  "/demo/complete",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { transactionId } = req.body as { transactionId?: string };
    if (!transactionId) throw new ApiError(400, "Transaction ID is required.");
    const payment = await PaymentModel.findOne({ transactionId, patientId: req.user!.id });
    if (!payment) throw new ApiError(404, "Payment record not found.");
    if (payment.gateway !== "DEMO") throw new ApiError(400, "This endpoint is only for demo payments.");
    if (payment.status === "PAID") {
      sendResponse({ res, statusCode: 200, message: "Payment already verified.", data: payment });
      return;
    }
    payment.status = "PAID";
    payment.paidAt = new Date();
    await payment.save();
    await AppointmentModel.findByIdAndUpdate(payment.appointmentId, {
      $set: { paymentStatus: "PAID", status: "CONFIRMED", transactionId },
    });
    sendResponse({ res, statusCode: 200, message: "Demo payment verified successfully.", data: payment });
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
