import mongoose, { Schema, model, Types, Model } from "mongoose";

export interface SlotDocument {
  doctorId: Types.ObjectId;
  doctorUserId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  consultationMode: "ONLINE" | "IN_PERSON";
  fee: number;
  isBooked: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const slotSchema = new Schema<SlotDocument>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    doctorUserId: { type: String, required: true, index: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    consultationMode: { type: String, enum: ["ONLINE", "IN_PERSON"], required: true },
    fee: { type: Number, required: true, min: 0 },
    isBooked: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

slotSchema.index({ doctorId: 1, date: 1, startTime: 1, endTime: 1, consultationMode: 1 }, { unique: true });
slotSchema.index({ doctorId: 1, date: 1, isBooked: 1, isActive: 1 });

export const SlotModel: Model<SlotDocument> = (mongoose.models.Slot as Model<SlotDocument>) || model<SlotDocument>("Slot", slotSchema);
