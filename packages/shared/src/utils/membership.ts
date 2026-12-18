import type { PickupPlace, UserRole, VerificationStatus } from '../types/schema';
import { MAX_PICKUP_PLACES } from '../types/schema';

export type MemberAccess = 'app' | 'pending' | 'blocked' | 'unregistered';

const OFFICE_ROLES: readonly UserRole[] = ['admin', 'staff'];

/** Tabs open for an approved member, or for the system admin and staff. */
export function memberAccess(profile: {
  roles?: readonly string[] | null;
  verificationStatus?: VerificationStatus | null;
} | null): MemberAccess {
  if (!profile) return 'unregistered';
  const roles = profile.roles ?? [];
  if (roles.some((role) => (OFFICE_ROLES as readonly string[]).includes(role))) return 'app';
  if (profile.verificationStatus === 'APPROVED') return 'app';
  if (profile.verificationStatus === 'REJECTED' || profile.verificationStatus === 'SUSPENDED') return 'blocked';
  return 'pending';
}

/** The reason an operator typed, preferring the private profile and then the newest history entry. */
export function decisionReason(
  privateReason: string | null | undefined,
  history: readonly { reason?: string | null }[] | null | undefined,
): string {
  const direct = privateReason?.trim() ?? '';
  if (direct) return direct;
  const events = history ?? [];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const reason = events[index]?.reason?.trim() ?? '';
    if (reason) return reason;
  }
  return '';
}

export function signupChannelLabel(channel: 'google' | 'email' | 'phone' | null): string {
  if (channel === 'google') return 'Gmail';
  if (channel === 'email') return 'อีเมล';
  if (channel === 'phone') return 'เบอร์โทร';
  return 'ไม่ทราบช่องทาง';
}

export function thaiPhoneOk(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('66') && (digits.length === 11 || digits.length === 10)) return true;
  return digits.startsWith('0') && (digits.length === 9 || digits.length === 10);
}

/** Refuses a registration save until the required identity, pin, branch, and role documents are present. */
export function registrationIssue(input: {
  firstName: string;
  lastName: string;
  phone: string;
  exactAddress: string;
  hasLocation: boolean;
  branchId: string;
  hasNationalId: boolean;
  buyer: boolean;
  seller: boolean;
  driver: boolean;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  hasDriverLicense: boolean;
}): string | null {
  if (!input.buyer && !input.seller && !input.driver) return 'เลือกบทบาทที่สมัครอย่างน้อยหนึ่งอย่าง';
  if (input.firstName.trim().length < 1) return 'ใส่ชื่อ';
  if (input.lastName.trim().length < 1) return 'ใส่นามสกุล';
  if (!thaiPhoneOk(input.phone)) return 'ใส่เบอร์โทรไทย เช่น 0812345678';
  if (input.exactAddress.trim().length < 1) return 'ใส่ที่อยู่';
  if (!input.hasLocation) return 'กดยืนยันตำแหน่งบนแผนที่';
  if (!input.branchId.trim()) return 'เลือกสาขา';
  if (!input.hasNationalId) return 'อัปโหลดบัตรประชาชน';
  if (input.seller && (!input.bankCode.trim() || !input.accountNumber.trim() || !input.accountName.trim())) {
    return 'ผู้ขายต้องใส่ธนาคาร เลขบัญชี และชื่อบัญชี';
  }
  if (input.driver && !input.hasDriverLicense) return 'พนักงานส่งต้องอัปโหลดใบขับขี่';
  return null;
}

/**
 * Email/password login for a phone member. The person types a phone number and a password.
 * OTP is not part of this sign-in.
 */
export function phoneMemberEmail(phoneE164: string): string | null {
  const digits = phoneE164.replace(/\D/g, '');
  if (!/^66\d{8,9}$/.test(digits)) return null;
  return `p${digits}@phone.local2hand.app`;
}

export function passwordIssue(password: string): string | null {
  if (password.length < 6) return 'รหัสผ่านอย่างน้อย 6 ตัว';
  return null;
}

/** At least one place, at most five, and the default id must be one of them. */
export function pickupPlacesIssue(places: readonly PickupPlace[], defaultId: string): string | null {
  if (places.length < 1) return 'ต้องมีจุดรับของอย่างน้อย 1 จุด';
  if (places.length > MAX_PICKUP_PLACES) return `กำหนดจุดรับของได้ไม่เกิน ${MAX_PICKUP_PLACES} จุด`;
  if (new Set(places.map((place) => place.id)).size !== places.length) return 'จุดรับของซ้ำกัน';
  if (!places.some((place) => place.id === defaultId)) return 'เลือกจุดรับของเริ่มต้น';
  if (places.some((place) => place.label.trim().length < 1 || place.exactAddress.trim().length < 1)) {
    return 'ใส่ชื่อจุดและที่อยู่ให้ครบทุกจุด';
  }
  return null;
}
