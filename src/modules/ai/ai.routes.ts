import { Router } from "express";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { env } from "../../config/env.js";
import { DepartmentModel } from "../departments/department.model.js";
import { DoctorModel } from "../doctors/doctor.model.js";

export const aiRouter = Router();

aiRouter.post(
  "/chat",
  asyncHandler(async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) {
      res.status(400).json({ success: false, message: "Message is required." });
      return;
    }

    // Provide grounded department/doctor suggestions from DB.
    const [departments, doctors] = await Promise.all([
      DepartmentModel.find({ isActive: true }).select("name slug description").limit(6).lean(),
      DoctorModel.find({ verificationStatus: "APPROVED" }).select("name departmentName location consultationFee _id").limit(5).lean(),
    ]);

    const context = `Departments: ${departments.map((d) => d.name).join(", ")}. Sample doctors: ${doctors
      .map((d) => `${d.name} (${d.departmentName}, ${d.location})`)
      .join("; ")}.`;

    if (!env.geminiApiKey) {
      const lower = message.toLowerCase();
      let suggestion = "General Medicine";
      if (lower.includes("heart") || lower.includes("chest")) suggestion = "Cardiology";
      else if (lower.includes("skin") || lower.includes("rash")) suggestion = "Dermatology";
      else if (lower.includes("head") || lower.includes("migraine") || lower.includes("nerve")) suggestion = "Neurology";
      else if (lower.includes("child") || lower.includes("baby")) suggestion = "Pediatrics";
      else if (lower.includes("bone") || lower.includes("joint") || lower.includes("back")) suggestion = "Orthopedics";

      res.status(200).json({
        success: true,
        message: "AI response generated",
        data: {
          reply:
            `Thanks for sharing. Based on what you described, you may consider consulting the ${suggestion} department for general guidance. ` +
            `This is not a diagnosis. If symptoms are severe, sudden, or worsening (such as chest pain, trouble breathing, or confusion), seek local emergency services immediately. ` +
            `You can use CareSync to find a verified specialist and book an appointment. (${context})`,
        },
      });
      return;
    }

    const prompt = [
      "You are CareSync Health Assistant. Provide general, cautious health guidance only.",
      "Rules: Do NOT diagnose. Do NOT prescribe medications. Encourage professional consultation.",
      "If symptoms may be urgent (chest pain, breathing trouble, stroke signs, severe bleeding, suicidal thoughts), clearly advise emergency services.",
      "Recommend a relevant department from the available list when appropriate and suggest booking a specialist on CareSync.",
      `Available context: ${context}`,
      `User message: ${message}`,
    ].join("\n");

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${env.geminiApiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
        }),
      },
    );

    if (!geminiRes.ok) {
      res.status(502).json({ success: false, message: "AI service is temporarily unavailable." });
      return;
    }

    const json = (await geminiRes.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const reply =
      json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() ||
      "I couldn't generate a response right now. Please try again.";

    res.status(200).json({ success: true, message: "AI response generated", data: { reply } });
  }),
);
