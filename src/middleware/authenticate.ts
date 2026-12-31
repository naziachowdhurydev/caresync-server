import { NextFunction, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { getAuth } from "../config/auth.js";
import { ApiError } from "../utils/ApiError.js";
import { AuthenticatedRequest, AuthUser, UserRole } from "../types/index.js";

export async function authenticate(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) {
      throw new ApiError(401, "Authentication required.");
    }

    const user = session.user as unknown as AuthUser & { role?: string };
    const role = (user.role as UserRole | undefined) ?? "USER";

    if (user.status === "SUSPENDED") {
      throw new ApiError(403, "Your account has been suspended.");
    }

    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role,
      image: user.image,
      phone: user.phone,
      bio: user.bio,
      location: user.location,
      status: user.status,
    };

    next();
  } catch (error) {
    next(error);
  }
}
