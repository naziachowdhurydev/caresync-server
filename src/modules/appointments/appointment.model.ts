import { Schema, model, models, Types , Model } from "mongoose";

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
  status: "PENDING" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  paymentStatus: "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "REFUNDED";
  totalAmount: number;
  transactionId?: string;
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
    symptoms: { type: String },
    status: {
      type: String,
      enum: ["PENDING", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"],
      default: "PENDING",
    },
    paymentStatus: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED"],
      default: "PENDING",
    },
    totalAmount: { type: Number, required: true, min: 0 },
    transactionId: { type: String },
  },
  { timestamps: true },
);

appointmentSchema.index(
  { doctorId: 1, slotId: 1, appointmentDate: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["PENDING", "CONFIRMED", "IN_PROGRESS"] } },
  },
);
appointmentSchema.index({ patientId: 1, createdAt: -1 });
appointmentSchema.index({ doctorUserId: 1, appointmentDate: 1, startTime: 1 });

export const AppointmentModel: Model<AppointmentDocument> = (models.Appointment as Model<AppointmentDocument>) || model<AppointmentDocument>("Appointment", appointmentSchema);
