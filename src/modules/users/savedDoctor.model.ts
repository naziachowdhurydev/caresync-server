import mongoose, { Schema, model, Types, Model } from "mongoose";

export interface SavedDoctorDocument {
  patientId: string;
  doctorId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const savedDoctorSchema = new Schema<SavedDoctorDocument>(
  {
    patientId: { type: String, required: true, index: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
  },
  { timestamps: true },
);

savedDoctorSchema.index({ patientId: 1, doctorId: 1 }, { unique: true });

export const SavedDoctorModel: Model<SavedDoctorDocument> = (mongoose.models.SavedDoctor as Model<SavedDoctorDocument>) || model<SavedDoctorDocument>("SavedDoctor", savedDoctorSchema);
