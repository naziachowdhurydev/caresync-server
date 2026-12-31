import mongoose, { Schema, model, Types, Model } from "mongoose";

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
export type PaymentValidationStatus = "PENDING" | "VALID" | "INVALID" | "NOT_REQUIRED";

export interface PaymentDocument {
  appointmentId: Types.ObjectId;
  patientId: string;
  doctorId: Types.ObjectId;
  transactionId: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  validationStatus: PaymentValidationStatus;
  gateway: "SSLCOMMERZ";
  gatewaySessionKey?: string;
  gatewayUrl?: string;
  initiationLeaseUntil?: Date;
  gatewayPaymentId?: string;
  gatewayReference?: string;
  gatewayResponse?: Record<string, unknown>;
  paidAt?: Date;
  failedAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<PaymentDocument>(
  {
    appointmentId: { type: Schema.Types.ObjectId, ref: "Appointment", required: true, index: true },
    patientId: { type: String, required: true, index: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true },
    transactionId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "BDT" },
    status: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"],
      default: "PENDING",
    },
    validationStatus: {
      type: String,
      enum: ["PENDING", "VALID", "INVALID", "NOT_REQUIRED"],
      default: "PENDING",
    },
    gateway: { type: String, enum: ["SSLCOMMERZ"], default: "SSLCOMMERZ" },
    gatewaySessionKey: { type: String },
    gatewayUrl: { type: String },
    initiationLeaseUntil: { type: Date },
    gatewayPaymentId: { type: String },
    gatewayReference: { type: String },
    gatewayResponse: { type: Schema.Types.Mixed },
    paidAt: { type: Date },
    failedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  { timestamps: true },
);

// At most one pending payment session per appointment (prevents concurrent duplicate charges).
paymentSchema.index(
  { appointmentId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "PENDING" },
    name: "uniq_pending_payment_per_appointment",
  },
);
paymentSchema.index({ appointmentId: 1, createdAt: -1 });
paymentSchema.index({ patientId: 1, createdAt: -1 });

export const PaymentModel: Model<PaymentDocument> =
  (mongoose.models.Payment as Model<PaymentDocument>) || model<PaymentDocument>("Payment", paymentSchema);
