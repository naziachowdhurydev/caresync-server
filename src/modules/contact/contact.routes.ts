import { Router } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ContactMessageModel } from "./contact.model.js";

export const contactRouter = Router();

contactRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { name, email, subject, message } = req.body as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof subject !== "string" ||
      typeof message !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !subject.trim() ||
      !message.trim()
    ) {
      res.status(400).json({ success: false, message: "All contact fields are required." });
      return;
    }

    const data = await ContactMessageModel.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      subject: subject.trim(),
      message: message.trim(),
    });

    sendResponse({ res, statusCode: 201, message: "Message received. We will get back to you soon.", data });
  }),
);
