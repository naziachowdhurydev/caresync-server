import mongoose, { Schema, model, Types, Model } from "mongoose";

export interface ReviewDocument {
  doctorId: Types.ObjectId;
  patientId: string;
  patientName: string;
  appointmentId: Types.ObjectId;
  rating: number;
  comment: string;
  isHidden: boolean;
  moderationHistory: Array<{
    action: "HIDDEN" | "RESTORED";
    adminId: string;
    adminName: string;
    reason?: string;
    createdAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const reviewSchema = new Schema<ReviewDocument>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    patientId: { type: String, required: true, index: true },
    patientName: { type: String, required: true },
    appointmentId: { type: Schema.Types.ObjectId, ref: "Appointment", required: true, unique: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, required: true, trim: true },
    isHidden: { type: Boolean, default: false, index: true },
    moderationHistory: {
      type: [{
        action: { type: String, enum: ["HIDDEN", "RESTORED"], required: true },
        adminId: { type: String, required: true },
        adminName: { type: String, required: true },
        reason: { type: String, maxlength: 500 },
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
  },
  { timestamps: true },
);

export const ReviewModel: Model<ReviewDocument> =
  (mongoose.models.Review as Model<ReviewDocument>) ||
  model<ReviewDocument>("Review", reviewSchema);
