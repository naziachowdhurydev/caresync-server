import mongoose, { Schema, model, Model } from "mongoose";

export interface UserDocument {
  _id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string;
  role: "USER" | "OPERATOR" | "ADMIN";
  phone?: string;
  location?: string;
  bio?: string;
  status: "ACTIVE" | "SUSPENDED";
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserDocument>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String },
    role: { type: String, enum: ["USER", "OPERATOR", "ADMIN"], default: "USER" },
    phone: { type: String },
    location: { type: String },
    bio: { type: String },
    status: { type: String, enum: ["ACTIVE", "SUSPENDED"], default: "ACTIVE" },
  },
  { timestamps: true, collection: "user" },
);

export const UserModel: Model<UserDocument> = (mongoose.models.User as Model<UserDocument>) || model<UserDocument>("User", userSchema);
