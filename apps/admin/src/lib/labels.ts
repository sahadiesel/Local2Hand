import type { UserRole, VerificationStatus } from '@local2hand/shared';

export const ROLE_LABEL: Record<UserRole, string> = {
  buyer: 'ผู้ซื้อ',
  seller: 'ผู้ขาย',
  driver: 'พนักงานส่ง',
  staff: 'พนักงาน',
  admin: 'แอดมิน',
  branch_admin: 'admin สาขา',
};

export function verificationLabel(status: VerificationStatus | null): string {
  if (status === 'PENDING') return 'รออนุมัติ';
  if (status === 'APPROVED') return 'อนุมัติ';
  if (status === 'REJECTED') return 'ไม่อนุมัติ';
  if (status === 'SUSPENDED') return 'ระงับบัญชี';
  return 'ยังไม่ส่งเอกสาร';
}

export function formatBangkokDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '—';
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(ms);
}

export function baht(amount: number): string {
  return new Intl.NumberFormat('th-TH', { style: 'currency', currency: 'THB', maximumFractionDigits: 0 }).format(amount);
}
