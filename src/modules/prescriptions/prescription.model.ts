import mongoose, { Schema, model, Types, Model } from "mongoose";

export interface PrescriptionDocument {
  appointmentId: Types.ObjectId;
  doctorId: Types.ObjectId;
  doctorName: string;
  doctorRegistrationNumber?: string;
  patientId: string;
  patientName: string;
  diagnosis: string;
  medications: Array<{ name: string; dosage: string; frequency: string; duration: string }>;
  instructions?: string;
  consultationNotes?: string;
  followUpDate?: string;
  createdAt: Date;
  updatedAt: Date;
}

const prescriptionSchema = new Schema<PrescriptionDocument>(
  {
    appointmentId: { type: Schema.Types.ObjectId, ref: "Appointment", required: true, unique: true },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    doctorName: { type: String, required: true },
    doctorRegistrationNumber: { type: String },
    patientId: { type: String, required: true, index: true },
    patientName: { type: String, required: true },
    diagnosis: { type: String, required: true },
    medications: [
      {
        name: { type: String, required: true },
        dosage: { type: String, required: true },
        frequency: { type: String, required: true },
        duration: { type: String, required: true },
      },
    ],
    instructions: { type: String },
    consultationNotes: { type: String, maxlength: 5000 },
    followUpDate: { type: String },
  },
  { timestamps: true },
);

export const PrescriptionModel: Model<PrescriptionDocument> = (mongoose.models.Prescription as Model<PrescriptionDocument>) || model<PrescriptionDocument>("Prescription", prescriptionSchema);
