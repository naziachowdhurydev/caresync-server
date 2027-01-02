import { DoctorModel } from "../doctors/doctor.model.js";
import { OperatorNotificationModel, OperatorNotificationCategory } from "./notification.model.js";

const preferenceForCategory: Record<OperatorNotificationCategory, "appointmentUpdates" | "scheduleUpdates" | "paymentUpdates"> = {
  APPOINTMENT: "appointmentUpdates",
  SCHEDULE: "scheduleUpdates",
  PAYMENT: "paymentUpdates",
};

export async function notifyOperator(params: {
  doctorUserId: string;
  category: OperatorNotificationCategory;
  title: string;
  message: string;
  reference?: string;
  dedupeKey: string;
}) {
  try {
    const doctor = await DoctorModel.findOne({ userId: params.doctorUserId })
      .select("notificationPreferences")
      .lean();
    if (!doctor) return;
    const preference = preferenceForCategory[params.category];
    if (doctor.notificationPreferences?.[preference] === false) return;
    await OperatorNotificationModel.updateOne(
      { dedupeKey: params.dedupeKey },
      {
        $setOnInsert: {
          doctorUserId: params.doctorUserId,
          category: params.category,
          title: params.title,
          message: params.message,
          reference: params.reference,
          dedupeKey: params.dedupeKey,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown notification persistence error.";
    console.error(`Could not persist ${params.category.toLowerCase()} notification: ${detail}`);
  }
}
