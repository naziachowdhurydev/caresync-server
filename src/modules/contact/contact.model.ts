import mongoose, { Schema, model, Model } from "mongoose";

export interface ContactMessageDocument {
  name: string;
  email: string;
  subject: string;
  message: string;
  status: "UNREAD" | "READ" | "RESOLVED";
  readAt?: Date;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const contactMessageSchema = new Schema<ContactMessageDocument>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    subject: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    status: { type: String, enum: ["UNREAD", "READ", "RESOLVED"], default: "UNREAD", index: true },
    readAt: { type: Date },
    resolvedAt: { type: Date },
  },
  { timestamps: true },
);

export const ContactMessageModel: Model<ContactMessageDocument> = (mongoose.models.ContactMessage as Model<ContactMessageDocument>) || model<ContactMessageDocument>("ContactMessage", contactMessageSchema);
