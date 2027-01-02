import mongoose, { Model, Schema, model } from "mongoose";

export type OperatorNotificationCategory = "APPOINTMENT" | "SCHEDULE" | "PAYMENT";

export interface OperatorNotificationDocument {
  doctorUserId: string;
  category: OperatorNotificationCategory;
  title: string;
  message: string;
  reference?: string;
  dedupeKey: string;
  readAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const operatorNotificationSchema = new Schema<OperatorNotificationDocument>(
  {
    doctorUserId: { type: String, required: true, index: true },
    category: { type: String, enum: ["APPOINTMENT", "SCHEDULE", "PAYMENT"], required: true },
    title: { type: String, required: true, maxlength: 120 },
    message: { type: String, required: true, maxlength: 500 },
    reference: { type: String, maxlength: 120 },
    dedupeKey: { type: String, required: true, unique: true },
    readAt: { type: Date },
  },
  { timestamps: true },
);

operatorNotificationSchema.index({ doctorUserId: 1, createdAt: -1 });
operatorNotificationSchema.index({ doctorUserId: 1, readAt: 1 });

export const OperatorNotificationModel: Model<OperatorNotificationDocument> =
  (mongoose.models.OperatorNotification as Model<OperatorNotificationDocument>) ||
  model<OperatorNotificationDocument>("OperatorNotification", operatorNotificationSchema);
