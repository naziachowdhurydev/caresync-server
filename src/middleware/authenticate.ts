import { NextFunction, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { getAuth } from "../config/auth.js";
import { ApiError } from "../utils/ApiError.js";
import { AuthenticatedRequest, AuthUser, UserRole } from "../types/index.js";
import { UserModel } from "../modules/users/user.model.js";

type MongoIdentifier = string | ObjectId;

function mongoIdentifierCandidates(value: string): MongoIdentifier[] {
  return ObjectId.isValid(value) ? [new ObjectId(value), value] : [value];
}

function isUserRole(role: string): role is UserRole {
  return role === "USER" || role === "OPERATOR" || role === "ADMIN";
}

async function getBearerUserId(
  authorization: string,
): Promise<string | null> {
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization);
  if (!match) return null;

  const auth = getAuth();
  const { payload } = await auth.api.verifyJWT({ body: { token: match[1] } });
  if (
    !payload ||
    typeof payload.sub !== "string" ||
    typeof payload.sessionId !== "string"
  ) {
    return null;
  }

  const db = mongoose.connection.db;
  if (!db) {
    throw new ApiError(503, "Authentication storage is unavailable.");
  }

  const activeSession = await db
    .collection<{
      _id: MongoIdentifier;
      userId: MongoIdentifier;
      expiresAt: Date;
    }>("session")
    .findOne({
      _id: { $in: mongoIdentifierCandidates(payload.sessionId) },
      userId: { $in: mongoIdentifierCandidates(payload.sub) },
      expiresAt: { $gt: new Date() },
    });

  return activeSession ? payload.sub : null;
}

async function getRequestUser(req: AuthenticatedRequest): Promise<AuthUser | null> {
  const auth = getAuth();
  const authorization = req.get("authorization");
  let userId: string | null;

  if (authorization !== undefined) {
    userId = await getBearerUserId(authorization);
  } else {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    userId = session?.user?.id ?? null;
  }

  if (!userId) return null;

  const user = await UserModel.findById(userId).lean();
  if (!user) return null;
  if (user.status === "SUSPENDED") {
    throw new ApiError(403, "Your account has been suspended.");
  }

  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: isUserRole(user.role) ? user.role : "USER",
    image: user.image,
    phone: user.phone,
    bio: user.bio,
    location: user.location,
    status: user.status,
  };
}

export async function authenticate(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      throw new ApiError(401, "Authentication required.");
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuthenticateUser(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const user = await getRequestUser(req);
    if (req.get("authorization") !== undefined && !user) {
      throw new ApiError(401, "The Bearer token is invalid or expired.");
    }
    req.user = user ?? undefined;
    next();
  } catch (error) {
    next(error);
  }
}
