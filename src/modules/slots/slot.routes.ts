import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { requireVerifiedOperator } from "../../middleware/requireVerifiedOperator.js";
import {
  getDoctorSlots,
  getMySlots,
  getSlotAvailabilityHandler,
  patchSlot,
  postSlot,
  removeSlot,
} from "./slot.controller.js";

export const slotRouter = Router();

slotRouter.get("/doctor/:doctorId", getDoctorSlots);
slotRouter.get("/:id/availability", getSlotAvailabilityHandler);
slotRouter.get("/mine", authenticate, authorize("OPERATOR"), requireVerifiedOperator, getMySlots);
slotRouter.post("/", authenticate, authorize("OPERATOR"), requireVerifiedOperator, postSlot);
slotRouter.patch("/:id", authenticate, authorize("OPERATOR"), requireVerifiedOperator, patchSlot);
slotRouter.delete("/:id", authenticate, authorize("OPERATOR"), requireVerifiedOperator, removeSlot);
