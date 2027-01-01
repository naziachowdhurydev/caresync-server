import mongoose, { Schema, model, Model } from "mongoose";

export interface AdminAuditDocument {
  adminId: string;
  adminEmail: string;
  action: string;
  entity: string;
  entityId: string;
  reason?: string;
  createdAt: Date;
}

const adminAuditSchema = new Schema<AdminAuditDocument>(
  {
    adminId: { type: String, required: true, index: true },
    adminEmail: { type: String, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: String, required: true },
    reason: { type: String, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

adminAuditSchema.index({ createdAt: -1 });

export const AdminAuditModel: Model<AdminAuditDocument> =
  (mongoose.models.AdminAudit as Model<AdminAuditDocument>) ||
  model<AdminAuditDocument>("AdminAudit", adminAuditSchema);
