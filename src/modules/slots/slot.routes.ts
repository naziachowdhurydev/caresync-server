import { Router } from "express";
import { authenticate } from "../../middleware/authenticate";
import { authorize } from "../../middleware/authorize";
import { getDoctorSlots, getMySlots, patchSlot, postSlot, removeSlot } from "./slot.controller";

export const slotRouter = Router();

slotRouter.get("/doctor/:doctorId", getDoctorSlots);
slotRouter.get("/mine", authenticate, authorize("OPERATOR"), getMySlots);
slotRouter.post("/", authenticate, authorize("OPERATOR"), postSlot);
slotRouter.patch("/:id", authenticate, authorize("OPERATOR"), patchSlot);
slotRouter.delete("/:id", authenticate, authorize("OPERATOR"), removeSlot);
