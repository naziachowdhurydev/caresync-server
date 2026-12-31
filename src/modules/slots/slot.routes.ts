import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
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
slotRouter.get("/mine", authenticate, authorize("OPERATOR"), getMySlots);
slotRouter.post("/", authenticate, authorize("OPERATOR"), postSlot);
slotRouter.patch("/:id", authenticate, authorize("OPERATOR"), patchSlot);
slotRouter.delete("/:id", authenticate, authorize("OPERATOR"), removeSlot);
