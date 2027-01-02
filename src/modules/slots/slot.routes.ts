import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { requireVerifiedOperator } from "../../middleware/requireVerifiedOperator.js";
import {
  getDoctorSlots,
  getMySlots,
  getMyUnavailableDates,
  getSlotAvailabilityHandler,
  patchSlot,
  postSlot,
  postUnavailableDate,
  removeUnavailableDate,
  removeSlot,
} from "./slot.controller.js";

export const slotRouter = Router();

slotRouter.get("/doctor/:doctorId", getDoctorSlots);
slotRouter.get("/:id/availability", getSlotAvailabilityHandler);
slotRouter.get("/mine", authenticate, authorize("OPERATOR"), requireVerifiedOperator, getMySlots);
slotRouter.get("/unavailable-dates/mine", authenticate, authorize("OPERATOR"), requireVerifiedOperator, getMyUnavailableDates);
slotRouter.post("/unavailable-dates", authenticate, authorize("OPERATOR"), requireVerifiedOperator, postUnavailableDate);
slotRouter.delete("/unavailable-dates/:id", authenticate, authorize("OPERATOR"), requireVerifiedOperator, removeUnavailableDate);
slotRouter.post("/", authenticate, authorize("OPERATOR"), requireVerifiedOperator, postSlot);
slotRouter.patch("/:id", authenticate, authorize("OPERATOR"), requireVerifiedOperator, patchSlot);
slotRouter.delete("/:id", authenticate, authorize("OPERATOR"), requireVerifiedOperator, removeSlot);
