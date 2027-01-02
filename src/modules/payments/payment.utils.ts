import crypto from "crypto";

export const CARESYNC_SERVICE_FEE = 0;

export function calculatePaymentAmounts(consultationFee: number, serviceFee = CARESYNC_SERVICE_FEE) {
  const fee = Number(consultationFee);
  const safeConsultationFee = Number.isFinite(fee) && fee >= 0 ? Math.round(fee * 100) / 100 : NaN;
  const safeServiceFee =
    Number.isFinite(serviceFee) && serviceFee >= 0 ? Math.round(serviceFee * 100) / 100 : NaN;
  return {
    consultationFee: safeConsultationFee,
    serviceFee: safeServiceFee,
    totalAmount: safeConsultationFee + safeServiceFee,
  };
}

export function makeTransactionId(): string {
  return `CS-TXN-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

export function makeBookingReference(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `CS-${datePart}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

/** Returns a short, single-line message safe to write to server logs. */
export function sanitizeGatewayDetailsForLog(message: string): string {
  return message.replace(/[\r\n]+/g, " ").slice(0, 200);
}
