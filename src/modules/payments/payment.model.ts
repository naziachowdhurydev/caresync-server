import { Schema, model, models, Types , Model } from "mongoose";

export interface PaymentDocument {
  appointmentId: Types.ObjectId;
  patientId: string;
  doctorId: Types.ObjectId;
  transactionId: string;
  amount: number;
  currency: string;
  status: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
  gateway: "SSLCOMMERZ" | "DEMO";
  gatewaySessionKey?: string;
  gatewayPaymentId?: string;
  paidAt?: Date;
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
    gateway: { type: String, enum: ["SSLCOMMERZ", "DEMO"], default: "SSLCOMMERZ" },
    gatewaySessionKey: { type: String },
    gatewayPaymentId: { type: String },
    paidAt: { type: Date },
  },
  { timestamps: true },
);

export const PaymentModel: Model<PaymentDocument> = (models.Payment as Model<PaymentDocument>) || model<PaymentDocument>("Payment", paymentSchema);
