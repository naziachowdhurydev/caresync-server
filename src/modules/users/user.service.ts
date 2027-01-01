import { ApiError } from "../../utils/ApiError.js";
import { UserModel } from "./user.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";

export async function getMe(userId: string) {
  const user = await UserModel.findById(userId)
    .select("_id name email emailVerified image role phone location bio status createdAt updatedAt")
    .lean();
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

function parseProfileUpdatePayload(payload: unknown): ProfileUpdatePayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ApiError(400, "A JSON object is required.");
  }

  const body = payload as Record<string, unknown>;
  const allowedKeys = new Set(["name", "phone", "location", "bio", "image"]);
  const unknownKey = Object.keys(body).find((key) => !allowedKeys.has(key));
  if (unknownKey) throw new ApiError(400, `Field "${unknownKey}" is not allowed.`);

  const readText = (key: keyof ProfileUpdatePayload, maxLength: number): string | undefined => {
    const value = body[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string") {
      throw new ApiError(400, `${key} must be a string.`);
    }

    const text = value.trim();
    if (text.length > maxLength) {
      throw new ApiError(400, `${key} must be ${maxLength} characters or fewer.`);
    }
    if (key === "name" && !text) {
      throw new ApiError(400, "Name cannot be empty.");
    }
    return text;
  };

  const update: ProfileUpdatePayload = {
    name: readText("name", 100),
    phone: readText("phone", 32),
    location: readText("location", 120),
    bio: readText("bio", 1000),
    image: readText("image", 2048),
  };

  if (Object.values(update).every((value) => value === undefined)) {
    throw new ApiError(400, "At least one profile field must be provided.");
  }

  return update;
}

export async function updateMe(userId: string, input: unknown) {
  const payload = parseProfileUpdatePayload(input);
  const allowed: ProfileUpdatePayload = {};
  if (typeof payload.name === "string") allowed.name = payload.name.trim();
  if (typeof payload.phone === "string") allowed.phone = payload.phone.trim();
  if (typeof payload.location === "string") allowed.location = payload.location.trim();
  if (typeof payload.bio === "string") allowed.bio = payload.bio.trim();
  if (typeof payload.image === "string") allowed.image = payload.image.trim();

  const user = await UserModel.findByIdAndUpdate(userId, allowed, {
    new: true,
    runValidators: true,
  })
    .select("_id name email emailVerified image role phone location bio status createdAt updatedAt")
    .lean();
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
