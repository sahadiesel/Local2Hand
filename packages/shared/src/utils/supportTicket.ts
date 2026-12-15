import { STANDARD_IMAGE_MAX_BYTES, isProtectedMediaPath, storagePathFromDownloadUrl } from './mediaPolicy';
import type { SupportCategory, SupportReplyStatus, SupportTicket, SupportTicketStatus, UserRole } from '../types/schema';

/** Each support photo uses the same 500 KB cap as catalog images. */
export const SUPPORT_ATTACHMENT_MAX_BYTES = STANDARD_IMAGE_MAX_BYTES;
export const SUPPORT_ATTACHMENT_MIN = 0;
export const SUPPORT_ATTACHMENT_MAX = 2;
export const SUPPORT_SUBJECT_MIN = 2;
export const SUPPORT_SUBJECT_MAX = 120;
export const SUPPORT_MESSAGE_MIN = 5;
export const SUPPORT_MESSAGE_MAX = 1000;
export const SUPPORT_REPLY_MIN = 2;
export const SUPPORT_REPLY_MAX = 2000;

const USER_ROLES: readonly UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin', 'branch_admin'];

export const SUPPORT_CATEGORY_LABEL: Record<SupportCategory, string> = {
  GENERAL: 'เรื่องทั่วไป',
  ORDER_PAYMENT: 'ออเดอร์และการชำระเงิน',
  EV_DELIVERY: 'รถ EV และการจัดส่ง',
  APP_ISSUE: 'ปัญหาแอป',
};

export const SUPPORT_STATUS_LABEL: Record<SupportTicketStatus, string> = {
  OPEN: 'รอดำเนินการ',
  IN_PROGRESS: 'กำลังดำเนินการ',
  RESOLVED: 'ปิดแล้ว',
};

export function isSupportCategory(value: unknown): value is SupportCategory {
  return value === 'GENERAL' || value === 'ORDER_PAYMENT' || value === 'EV_DELIVERY' || value === 'APP_ISSUE';
}

export function isSupportTicketStatus(value: unknown): value is SupportTicketStatus {
  return value === 'OPEN' || value === 'IN_PROGRESS' || value === 'RESOLVED';
}

export function isSupportReplyStatus(value: unknown): value is SupportReplyStatus {
  return value === 'IN_PROGRESS' || value === 'RESOLVED';
}

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && USER_ROLES.includes(value as UserRole);
}

/** Client-generated ids. Slashes would escape the storage folder. */
export function supportTicketIdAccepted(ticketId: string): boolean {
  return /^[A-Za-z0-9_-]{8,128}$/.test(ticketId);
}

export function supportImageWithinCap(bytes: number): boolean {
  return Number.isInteger(bytes) && bytes >= 0 && bytes <= SUPPORT_ATTACHMENT_MAX_BYTES;
}

/**
 * 0–2 download URLs, each under `support_attachments/{ticketId}/`.
 * That prefix is protected, so a purge job cannot delete the photos.
 */
export function supportAttachmentUrlsAccepted(urls: readonly string[], ticketId: string): boolean {
  if (!supportTicketIdAccepted(ticketId)) return false;
  if (!Number.isInteger(urls.length) || urls.length < SUPPORT_ATTACHMENT_MIN || urls.length > SUPPORT_ATTACHMENT_MAX) return false;
  if (urls.length === 0) return true;
  const prefix = `support_attachments/${ticketId}/`;
  const paths = urls.map(storagePathFromDownloadUrl);
  if (paths.some((path) => path === null)) return false;
  const unique = new Set(paths);
  if (unique.size !== paths.length) return false;
  return paths.every((path) => {
    const value = path ?? '';
    return value.startsWith(prefix) && isProtectedMediaPath(value);
  });
}

export function readSupportTicket(data: unknown): SupportTicket | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  if (typeof raw.uid !== 'string' || !raw.uid || !isUserRole(raw.role)) return null;
  if (!isSupportCategory(raw.category) || !isSupportTicketStatus(raw.status)) return null;
  if (typeof raw.subject !== 'string' || typeof raw.message !== 'string' || typeof raw.createdAt !== 'string') return null;
  if (raw.orderId !== null && typeof raw.orderId !== 'string') return null;
  if (raw.adminReply !== null && typeof raw.adminReply !== 'string') return null;
  if (raw.repliedAt !== null && typeof raw.repliedAt !== 'string') return null;
  if (!Array.isArray(raw.attachmentUrls) || raw.attachmentUrls.length > SUPPORT_ATTACHMENT_MAX) return null;
  if (raw.attachmentUrls.some((url) => typeof url !== 'string' || !url.startsWith('https://'))) return null;
  return {
    uid: raw.uid,
    role: raw.role,
    category: raw.category,
    orderId: raw.orderId,
    subject: raw.subject,
    message: raw.message,
    attachmentUrls: raw.attachmentUrls,
    status: raw.status,
    branchId: typeof raw.branchId === 'string' && raw.branchId ? raw.branchId : null,
    adminReply: raw.adminReply,
    repliedAt: raw.repliedAt,
    createdAt: raw.createdAt,
  };
}
