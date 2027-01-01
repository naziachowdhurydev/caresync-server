import mongoose, { Schema, model, Model } from "mongoose";

export interface ClinicDocument {
  name: string;
  address: string;
  city: string;
  phone?: string;
  email?: string;
  description?: string;
  imageUrl?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const clinicSchema = new Schema<ClinicDocument>(
  {
    name: { type: String, required: true, trim: true, unique: true },
    address: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    description: { type: String, trim: true, maxlength: 2000 },
    imageUrl: { type: String, trim: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
);

export const ClinicModel: Model<ClinicDocument> =
  (mongoose.models.Clinic as Model<ClinicDocument>) ||
  model<ClinicDocument>("Clinic", clinicSchema);
