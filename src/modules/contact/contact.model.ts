import { Schema, model, models } from "mongoose";

export interface ContactMessageDocument {
  name: string;
  email: string;
  subject: string;
  message: string;
  createdAt: Date;
  updatedAt: Date;
}

const contactMessageSchema = new Schema<ContactMessageDocument>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    subject: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
  },
  { timestamps: true },
);

export const ContactMessageModel =
  models.ContactMessage ||
  model<ContactMessageDocument>("ContactMessage", contactMessageSchema);
