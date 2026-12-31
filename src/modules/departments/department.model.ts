import mongoose, { Schema, model, Model } from "mongoose";

export interface DepartmentDocument {
  name: string;
  slug: string;
  description: string;
  icon: string;
  imageUrl?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const departmentSchema = new Schema<DepartmentDocument>(
  {
    name: { type: String, required: true, trim: true, unique: true },
    slug: { type: String, required: true, trim: true, unique: true, lowercase: true },
    description: { type: String, required: true },
    icon: { type: String, required: true },
    imageUrl: { type: String },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const DepartmentModel: Model<DepartmentDocument> = (mongoose.models.Department as Model<DepartmentDocument>) || model<DepartmentDocument>("Department", departmentSchema);
