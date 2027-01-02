import mongoose, { Schema, model, Types, Model } from "mongoose";

export interface DoctorDocument {
  userId: string;
  name: string;
  email: string;
  phone?: string;
  image?: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
  departmentId: Types.ObjectId;
  departmentName: string;
  specialties: string[];
  qualifications: string[];
  experienceYears: number;
  medicalLicenseNumber: string;
  consultationFee: number;
  clinicAffiliation?: string;
  location: string;
  consultationModes: Array<"ONLINE" | "IN_PERSON">;
  bio?: string;
  ratingAverage: number;
  ratingCount: number;
  verificationStatus: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
  isFeatured: boolean;
  notificationPreferences?: {
    appointmentUpdates: boolean;
    scheduleUpdates: boolean;
    paymentUpdates: boolean;
  };
  createdAt: Date;
  updatedAt: Date;
}

const doctorSchema = new Schema<DoctorDocument>(
  {
    userId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, trim: true, maxlength: 40 },
    image: { type: String },
    gender: { type: String, enum: ["MALE", "FEMALE", "OTHER"] },
    departmentId: { type: Schema.Types.ObjectId, ref: "Department", required: true, index: true },
    departmentName: { type: String, required: true },
    specialties: { type: [String], default: [] },
    qualifications: { type: [String], default: [] },
    experienceYears: { type: Number, required: true, min: 0 },
    medicalLicenseNumber: { type: String, required: true },
    consultationFee: { type: Number, required: true, min: 0 },
    clinicAffiliation: { type: String },
    location: { type: String, required: true },
    consultationModes: {
      type: [String],
      enum: ["ONLINE", "IN_PERSON"],
      default: ["ONLINE", "IN_PERSON"],
    },
    bio: { type: String },
    ratingAverage: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    verificationStatus: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"],
      default: "PENDING",
      index: true,
    },
    isFeatured: { type: Boolean, default: false },
    notificationPreferences: {
      appointmentUpdates: { type: Boolean, default: true },
      scheduleUpdates: { type: Boolean, default: true },
      paymentUpdates: { type: Boolean, default: true },
    },
  },
  { timestamps: true },
);

doctorSchema.index({ name: "text", departmentName: "text", location: "text", specialties: "text" });
doctorSchema.index({ departmentId: 1, consultationFee: 1, ratingAverage: -1 });

export const DoctorModel: Model<DoctorDocument> = (mongoose.models.Doctor as Model<DoctorDocument>) || model<DoctorDocument>("Doctor", doctorSchema);
