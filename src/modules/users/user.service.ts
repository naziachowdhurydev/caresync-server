import { ApiError } from "../../utils/ApiError.js";
import { UserModel } from "./user.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";

export async function getMe(userId: string) {
  const user = await UserModel.findById(userId).lean();
  if (!user) throw new ApiError(404, "User not found.");
  return user;
}

export interface ProfileUpdatePayload {
  name?: string;
  phone?: string;
  location?: string;
  bio?: string;
  image?: string;
}

export async function updateMe(userId: string, payload: ProfileUpdatePayload) {
  const allowed: ProfileUpdatePayload = {};
  if (typeof payload.name === "string") allowed.name = payload.name.trim();
  if (typeof payload.phone === "string") allowed.phone = payload.phone.trim();
  if (typeof payload.location === "string") allowed.location = payload.location.trim();
  if (typeof payload.bio === "string") allowed.bio = payload.bio.trim();
  if (typeof payload.image === "string") allowed.image = payload.image.trim();

  const user = await UserModel.findByIdAndUpdate(userId, allowed, {
    new: true,
    runValidators: true,
  }).lean();
  if (!user) throw new ApiError(404, "User not found.");

  // Keep doctor profile in sync for operator users.
  await DoctorModel.findOneAndUpdate(
    { userId },
    {
      ...(allowed.name ? { name: allowed.name } : {}),
      ...(allowed.image ? { image: allowed.image } : {}),
      ...(allowed.location ? { location: allowed.location } : {}),
      ...(allowed.bio ? { bio: allowed.bio } : {}),
    },
  );

  return user;
}
