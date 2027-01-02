import { Router } from "express";
import { env, isProduction } from "../../config/env.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { AuthenticatedRequest } from "../../types/index.js";
import { PaymentModel } from "./payment.model.js";
import {
  getPaymentStatus,
  initiatePayment,
  listPaymentHistory,
  markPaymentFailedOrCancelled,
  markPaymentPaid,
  sanitizeGatewayDetails,
  verifySslCommerzPayment,
} from "./payment.service.js";
import { sanitizeGatewayDetailsForLog } from "./payment.utils.js";

export const paymentRouter = Router();

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function withQuery(path: string, params: Record<string, string>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const queryString = query.toString();
  return queryString ? `${path}?${queryString}` : path;
}

function clientSuccessUrl(transactionId: string): string {
  return withQuery(`${env.clientUrl}/payment/success`, { transactionId });
}

function clientFailedUrl(transactionId: string, reason: string): string {
  return withQuery(`${env.clientUrl}/payment/failed`, { transactionId, reason });
}

function clientCancelledUrl(transactionId: string, reason = "cancelled"): string {
  return withQuery(`${env.clientUrl}/payment/cancelled`, { transactionId, reason });
}

function logCallbackError(context: string, error: unknown) {
  if (isProduction) return;
  const message = error instanceof Error ? error.message : "Unexpected error";
  console.error(`${context}: ${sanitizeGatewayDetailsForLog(message)}`);
}

paymentRouter.post(
  "/initiate",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = asRecord(req.body);
    const data = await initiatePayment(req.user!, body.appointmentId);
    sendResponse({
      res,
      statusCode: 200,
      message: "Payment session created successfully",
      data,
    });
  }),
);

paymentRouter.post(
  "/success",
  asyncHandler(async (req, res) => {
    const body = asRecord(req.body);
    const tranId = stringField(body, "tran_id");
    if (!tranId) {
      res.redirect(clientFailedUrl("", "missing_transaction"));
      return;
    }

    const payment = await PaymentModel.findOne({ transactionId: tranId });
    if (!payment) {
      res.redirect(clientFailedUrl(tranId, "payment_not_found"));
      return;
    }
    if (payment.status === "PAID" && payment.validationStatus === "VALID") {
      res.redirect(clientSuccessUrl(tranId));
      return;
    }
    if (payment.status === "PAID") {
      res.redirect(clientFailedUrl(tranId, "validation_failed"));
      return;
    }
    if (payment.status === "REFUNDED") {
      res.redirect(clientFailedUrl(tranId, "refunded"));
      return;
    }

    const valId = stringField(body, "val_id");
    if (!valId) {
      await PaymentModel.updateOne(
        { _id: payment._id, status: { $ne: "PAID" } },
        {
          $set: {
            validationStatus: "INVALID",
            gatewayResponse: sanitizeGatewayDetails(body),
          },
        },
      );
      res.redirect(clientFailedUrl(tranId, "missing_validation_id"));
      return;
    }

    try {
      const validationRecord = await verifySslCommerzPayment(payment, valId, body);
      await markPaymentPaid(payment, validationRecord, body);
      res.redirect(clientSuccessUrl(tranId));
    } catch (error) {
      logCallbackError("Payment success callback failed", error);
      const statusCode = error instanceof ApiError ? error.statusCode : 500;
      if (statusCode === 400) {
        await PaymentModel.updateOne(
          { _id: payment._id, status: { $ne: "PAID" } },
          { $set: { validationStatus: "INVALID" } },
        );
      }
      const reason =
        statusCode === 503
          ? "verification_unavailable"
          : statusCode === 400
            ? "validation_failed"
            : statusCode === 409
              ? "not_eligible"
              : "verification_error";
      res.redirect(clientFailedUrl(tranId, reason));
    }
  }),
);

paymentRouter.post(
  "/fail",
  asyncHandler(async (req, res) => {
    const body = asRecord(req.body);
    const tranId = stringField(body, "tran_id");
    let payment = null;
    try {
      payment = await markPaymentFailedOrCancelled(tranId, "FAILED", body);
    } catch (error) {
      logCallbackError("Payment fail callback failed", error);
    }
    if (payment?.status === "PAID" && payment.validationStatus === "VALID") {
      res.redirect(clientSuccessUrl(tranId));
      return;
    }
    res.redirect(clientFailedUrl(tranId, "failed"));
  }),
);

paymentRouter.post(
  "/cancel",
  asyncHandler(async (req, res) => {
    const body = asRecord(req.body);
    const tranId = stringField(body, "tran_id");
    let payment = null;
    try {
      payment = await markPaymentFailedOrCancelled(tranId, "CANCELLED", body);
    } catch (error) {
      logCallbackError("Payment cancel callback failed", error);
    }
    if (payment?.status === "PAID" && payment.validationStatus === "VALID") {
      res.redirect(clientSuccessUrl(tranId));
      return;
    }
    res.redirect(clientCancelledUrl(tranId, "cancelled"));
  }),
);

paymentRouter.post(
  "/ipn",
  asyncHandler(async (req, res) => {
    const body = asRecord(req.body);
    const tranId = stringField(body, "tran_id");
    const valId = stringField(body, "val_id");
    if (!tranId || !valId) {
      throw new ApiError(400, "SSLCommerz transaction ID and validation ID are required.");
    }
    const payment = await PaymentModel.findOne({ transactionId: tranId });
    if (!payment) {
      throw new ApiError(404, "Payment record not found.");
    }
    if (payment.status === "PAID" && payment.validationStatus === "VALID") {
      sendResponse({
        res,
        statusCode: 200,
        message: "SSLCommerz IPN already processed",
        data: { transactionId: tranId, status: "PAID" },
      });
      return;
    }
    if (payment.status === "PAID") {
      throw new ApiError(409, "Payment is marked paid but has no valid gateway verification.");
    }
    if (payment.status === "REFUNDED") {
      throw new ApiError(409, "Refunded payments cannot be processed.");
    }

    try {
      const validationRecord = await verifySslCommerzPayment(payment, valId, body);
      const { payment: paidPayment } = await markPaymentPaid(payment, validationRecord, body);
      sendResponse({
        res,
        statusCode: 200,
        message: "SSLCommerz IPN processed successfully",
        data: { transactionId: tranId, status: paidPayment.status },
      });
    } catch (error) {
      if (error instanceof ApiError && error.statusCode === 400) {
        await PaymentModel.updateOne(
          { _id: payment._id, status: { $ne: "PAID" } },
          { $set: { validationStatus: "INVALID" } },
        );
      }
      throw error;
    }
  }),
);

paymentRouter.get(
  "/history",
  authenticate,
  authorize("USER"),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await listPaymentHistory(req.user!.id);
    sendResponse({
      res,
      statusCode: 200,
      message: "Payment history retrieved successfully",
      data,
    });
  }),
);

paymentRouter.get(
  "/status/:transactionId",
  authenticate,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const data = await getPaymentStatus(req.user!, req.params.transactionId);
    sendResponse({
      res,
      statusCode: 200,
      message: "Payment status retrieved successfully",
      data,
    });
  }),
);
