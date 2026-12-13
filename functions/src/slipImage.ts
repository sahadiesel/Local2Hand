import { SLIP_IMAGE_MAX_BYTES } from '@local2hand/shared';
import { HttpsError } from 'firebase-functions/v2/https';

export function estimatedBase64Bytes(input: string): number {
  const payload = input.replace(/^data:[^;]+;base64,/i, '').replace(/\s/g, '');
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function readSlipImage(data: unknown): string {
  if (!data || typeof data !== 'object') {
    throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  }
  const image = (data as { slipImageBase64?: unknown }).slipImageBase64;
  if (typeof image !== 'string' || image.trim().length < 8) {
    throw new HttpsError('invalid-argument', 'ไม่พบรูปสลิป');
  }
  if (estimatedBase64Bytes(image) > SLIP_IMAGE_MAX_BYTES) {
    throw new HttpsError('invalid-argument', 'รูปสลิปต้องไม่เกิน 1MB');
  }
  return image;
}

export function readSlipStoragePath(data: unknown, orderId: string): string | null {
  if (!data || typeof data !== 'object' || !('slipStoragePath' in data)) return null;
  const path = (data as { slipStoragePath?: unknown }).slipStoragePath;
  if (path === undefined || path === null || path === '') return null;
  const pattern = new RegExp(`^order_slips/${orderId}/[A-Za-z0-9._-]{1,180}$`);
  if (typeof path !== 'string' || !pattern.test(path)) {
    throw new HttpsError('invalid-argument', 'ที่เก็บรูปสลิปไม่ถูกต้อง');
  }
  return path;
}

export function readOrderId(data: unknown): string {
  if (!data || typeof data !== 'object') {
    throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  }
  const orderId = (data as { orderId?: unknown }).orderId;
  if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) {
    throw new HttpsError('invalid-argument', 'orderId ไม่ถูกต้อง');
  }
  return orderId;
}
