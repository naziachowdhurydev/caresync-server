import mongoose, { Schema, model, Model } from "mongoose";

export interface PlatformSettingsDocument {
  key: "platform";
  serviceFee: number;
  maxConsultationFee: number;
  createdAt: Date;
  updatedAt: Date;
}

const platformSettingsSchema = new Schema<PlatformSettingsDocument>(
  {
    key: { type: String, enum: ["platform"], default: "platform", unique: true },
    serviceFee: { type: Number, required: true, min: 0, default: 0 },
    maxConsultationFee: { type: Number, required: true, min: 0, default: 100000 },
  },
  { timestamps: true },
);

export const PlatformSettingsModel: Model<PlatformSettingsDocument> =
  (mongoose.models.PlatformSettings as Model<PlatformSettingsDocument>) ||
  model<PlatformSettingsDocument>("PlatformSettings", platformSettingsSchema);
