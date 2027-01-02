import mongoose, { Model, Schema, Types, model } from "mongoose";

export interface UnavailableDateDocument {
  doctorId: Types.ObjectId;
  doctorUserId: string;
  date: string;
  reason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const unavailableDateSchema = new Schema<UnavailableDateDocument>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    doctorUserId: { type: String, required: true, index: true },
    date: { type: String, required: true },
    reason: { type: String, maxlength: 200 },
  },
  { timestamps: true },
);

unavailableDateSchema.index({ doctorId: 1, date: 1 }, { unique: true });

export const UnavailableDateModel: Model<UnavailableDateDocument> =
  (mongoose.models.UnavailableDate as Model<UnavailableDateDocument>) ||
  model<UnavailableDateDocument>("UnavailableDate", unavailableDateSchema);
