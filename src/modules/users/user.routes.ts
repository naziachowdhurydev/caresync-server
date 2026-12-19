import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { getMyProfile, patchMyProfile } from "./user.controller";

export const userRouter = Router();

userRouter.get("/me", authenticate, getMyProfile);
userRouter.patch("/me", authenticate, patchMyProfile);
