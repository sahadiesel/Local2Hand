import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

const CODE = /^\d{4}$/;
const HASH = /^[a-f0-9]{64}$/;

export function generateDeliveryOtp(): string {
  return randomInt(0, 10_000).toString().padStart(4, '0');
}

export function hashDeliveryOtp(code: string, pepper: string): string {
  if (!CODE.test(code)) throw new Error('OTP must be 4 digits');
  if (pepper.trim().length < 16) throw new Error('OTP pepper is too short');
  return createHmac('sha256', pepper.trim()).update(code).digest('hex');
}

export function deliveryOtpMatches(code: string, expectedHash: string, pepper: string): boolean {
  if (!CODE.test(code) || !HASH.test(expectedHash)) return false;
  let actual: string;
  try {
    actual = hashDeliveryOtp(code, pepper);
  } catch {
    return false;
  }
  const left = Buffer.from(actual);
  const right = Buffer.from(expectedHash);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
