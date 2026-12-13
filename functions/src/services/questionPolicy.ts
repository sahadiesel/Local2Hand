import { inspectText } from '@local2hand/shared';

export type QuestionRejectReason = 'empty' | 'too_long' | 'thai_phone' | 'off_platform';

export type QuestionDecision =
  | { ok: true; text: string }
  | { ok: false; reason: QuestionRejectReason; message: string };

const MESSAGES: Record<QuestionRejectReason, string> = {
  empty: 'กรุณาพิมพ์ข้อความ',
  too_long: 'ข้อความยาวเกิน 500 ตัวอักษร',
  thai_phone: 'ห้ามใส่เบอร์โทรในข้อความ',
  off_platform: 'ห้ามชวนติดต่อนอกแอป เช่น ไลน์ หรือโทร',
};

/** Shared gate for product questions and seller replies. */
export function reviewPublicMessage(input: string): QuestionDecision {
  const text = input.trim();
  if (text.length < 2) return { ok: false, reason: 'empty', message: MESSAGES.empty };
  if (text.length > 500) return { ok: false, reason: 'too_long', message: MESSAGES.too_long };
  const inspection = inspectText(text);
  if (inspection.reasons.includes('thai_phone')) {
    return { ok: false, reason: 'thai_phone', message: MESSAGES.thai_phone };
  }
  if (inspection.reasons.includes('off_platform')) {
    return { ok: false, reason: 'off_platform', message: MESSAGES.off_platform };
  }
  return { ok: true, text };
}

export function canSellerReply(sellerId: unknown, callerUid: string): boolean {
  return typeof sellerId === 'string' && sellerId.length > 0 && sellerId === callerUid;
}
