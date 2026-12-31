import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { getMyProfile, patchMyProfile } from "./user.controller.js";

export const userRouter = Router();

userRouter.get("/me", authenticate, getMyProfile);
userRouter.patch("/me", authenticate, patchMyProfile);
