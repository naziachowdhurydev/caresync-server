import mongoose, { Schema, model, Types, Model } from "mongoose";

export type AppointmentStatus =
  | "PENDING_PAYMENT"
  | "PENDING"
  | "CONFIRMED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  "PENDING_PAYMENT",
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
];

export const PAYMENT_PENDING_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  "PENDING_PAYMENT",
  "PENDING",
];

export interface AppointmentDocument {
  patientId: string;
  patientName: string;
  patientEmail: string;
  patientImage?: string;
  doctorId: Types.ObjectId;
  doctorUserId: string;
  doctorName: string;
  departmentName: string;
  slotId: Types.ObjectId;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  consultationMode: "ONLINE" | "IN_PERSON";
  symptoms?: string;
  status: AppointmentStatus;
  paymentStatus: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
  totalAmount: number;
  consultationFee?: number;
  platformFee?: number;
  doctorEarnings?: number;
  patientArrivedAt?: Date;
  bookingReference?: string;
  transactionId?: string;
  paymentReference?: string;
  paymentId?: Types.ObjectId;
  paymentExpiresAt?: Date;
  cancellationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const appointmentSchema = new Schema<AppointmentDocument>(
  {
    patientId: { type: String, required: true, index: true },
    patientName: { type: String, required: true },
    patientEmail: { type: String, required: true },
    patientImage: { type: String },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    doctorUserId: { type: String, required: true, index: true },
    doctorName: { type: String, required: true },
    departmentName: { type: String, required: true },
    slotId: { type: Schema.Types.ObjectId, ref: "Slot", required: true, index: true },
    appointmentDate: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    consultationMode: { type: String, enum: ["ONLINE", "IN_PERSON"], required: true },
    symptoms: { type: String, maxlength: 1000 },
    status: {
      type: String,
      enum: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
      default: "PENDING_PAYMENT",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"],
      default: "PENDING",
      index: true,
    },
    totalAmount: { type: Number, required: true, min: 0 },
    consultationFee: { type: Number, min: 0 },
    platformFee: { type: Number, min: 0 },
    doctorEarnings: { type: Number, min: 0 },
    patientArrivedAt: { type: Date },
    bookingReference: { type: String },
    transactionId: { type: String },
    paymentReference: { type: String },
    paymentId: { type: Schema.Types.ObjectId, ref: "Payment" },
    paymentExpiresAt: { type: Date },
    cancellationReason: { type: String, maxlength: 500 },
  },
  { timestamps: true },
);

appointmentSchema.index(
  { doctorId: 1, slotId: 1, appointmentDate: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS"] },
    },
    name: "uniq_active_doctor_slot_appointment",
  },
);
appointmentSchema.index(
  { slotId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS"] },
    },
    name: "uniq_active_slot_appointment",
  },
);
appointmentSchema.index(
  { bookingReference: 1 },
  {
    unique: true,
    partialFilterExpression: { bookingReference: { $type: "string" } },
    name: "uniq_booking_reference",
  },
);
appointmentSchema.index(
  { doctorId: 1, appointmentDate: 1, startTime: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["PENDING_PAYMENT", "PENDING", "CONFIRMED", "IN_PROGRESS"] },
    },
    name: "uniq_active_doctor_time_appointment",
  },
);
appointmentSchema.index({ patientId: 1, createdAt: -1 });
appointmentSchema.index({ doctorUserId: 1, appointmentDate: 1, startTime: 1 });
appointmentSchema.index({ status: 1, paymentExpiresAt: 1 });

export const AppointmentModel: Model<AppointmentDocument> =
  (mongoose.models.Appointment as Model<AppointmentDocument>) ||
  model<AppointmentDocument>("Appointment", appointmentSchema);
