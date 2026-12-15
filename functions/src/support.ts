import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  canModerateBranch,
  collectionNames,
  isSupportCategory,
  isSupportReplyStatus,
  supportAttachmentUrlsAccepted,
  supportTicketIdAccepted,
  type UserRole,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 30 };
const ORDER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ROLES: readonly UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin', 'branch_admin'];

function requireAuth(request: { auth?: { uid: string; token: object } | undefined }): { uid: string; token: object } {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return { uid: request.auth.uid, token: request.auth.token };
}

function asRecord(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  return data as Record<string, unknown>;
}

function bounded(value: unknown, min: number, max: number, label: string): string {
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', label);
  const text = value.trim();
  if (text.length < min || text.length > max) throw new HttpsError('invalid-argument', label);
  return text;
}

function pickRole(value: unknown): UserRole {
  if (!Array.isArray(value)) return 'buyer';
  const roles = value.filter((role): role is UserRole => typeof role === 'string' && ROLES.includes(role as UserRole));
  if (roles.includes('buyer')) return 'buyer';
  if (roles.includes('seller')) return 'seller';
  return roles[0] ?? 'buyer';
}

function readOrderId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !ORDER_ID.test(value)) {
    throw new HttpsError('invalid-argument', 'เลขออเดอร์ไม่ถูกต้อง');
  }
  return value;
}

function readAttachments(value: unknown, ticketId: string): string[] {
  if (!Array.isArray(value) || value.length > 2 || value.some((url) => typeof url !== 'string')) {
    throw new HttpsError('invalid-argument', 'แนบรูปได้ไม่เกิน 2 รูป');
  }
  const urls = value.filter((url): url is string => typeof url === 'string');
  if (!supportAttachmentUrlsAccepted(urls, ticketId)) {
    throw new HttpsError('invalid-argument', 'รูปแนบต้องอยู่ในโฟลเดอร์ของเรื่องนี้ และไม่เกิน 2 รูป');
  }
  return urls;
}

export const createSupportTicket = onCall(callOptions, async (request) => {
  const { uid } = requireAuth(request);
  const data = asRecord(request.data);
  const ticketId = typeof data.ticketId === 'string' ? data.ticketId : '';
  const category = data.category;
  if (!supportTicketIdAccepted(ticketId)) throw new HttpsError('invalid-argument', 'รหัสเรื่องไม่ถูกต้อง');
  if (!isSupportCategory(category)) throw new HttpsError('invalid-argument', 'เลือกหมวดเรื่องไม่ถูกต้อง');
  const subject = bounded(data.subject, 2, 120, 'หัวข้อต้องมี 2 ถึง 120 ตัวอักษร');
  const message = bounded(data.message, 5, 1000, 'ข้อความต้องมี 5 ถึง 1000 ตัวอักษร');
  const attachmentUrls = readAttachments(data.attachmentUrls, ticketId);
  const orderId = readOrderId(data.orderId);
  const db = getFirestore();
  let branchId: string | null = null;
  if (orderId) {
    const order = await db.collection(collectionNames.orders).doc(orderId).get();
    const buyerId = order.get('buyerId');
    const sellerId = order.get('sellerId');
    if (!order.exists || (buyerId !== uid && sellerId !== uid)) {
      throw new HttpsError('permission-denied', 'แจ้งปัญหาได้เฉพาะออเดอร์ของตัวเอง');
    }
    branchId = typeof order.get('branchId') === 'string' && order.get('branchId') ? order.get('branchId') as string : null;
  }
  const user = await db.collection(collectionNames.users).doc(uid).get();
  if (!branchId) {
    const home = user.get('branchId');
    branchId = typeof home === 'string' && home ? home : null;
  }
  const ref = db.collection(collectionNames.supportTickets).doc(ticketId);
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) throw new HttpsError('already-exists', 'เรื่องนี้ถูกส่งแล้ว');
    tx.set(ref, {
      uid,
      role: pickRole(user.get('roles')),
      category,
      orderId,
      branchId,
      subject,
      message,
      attachmentUrls,
      status: 'OPEN',
      adminReply: null,
      repliedAt: null,
      createdAt: new Date().toISOString(),
    });
  });
  return { ticketId };
});

export const replySupportTicket = onCall(callOptions, async (request) => {
  const { uid, token } = requireAuth(request);
  const data = asRecord(request.data);
  const ticketId = typeof data.ticketId === 'string' ? data.ticketId : '';
  const status = data.status;
  if (!supportTicketIdAccepted(ticketId)) throw new HttpsError('invalid-argument', 'รหัสเรื่องไม่ถูกต้อง');
  if (!isSupportReplyStatus(status)) {
    throw new HttpsError('invalid-argument', 'สถานะต้องเป็นกำลังดำเนินการหรือปิดเคส');
  }
  const adminReply = bounded(data.adminReply, 2, 2000, 'คำตอบต้องมี 2 ถึง 2000 ตัวอักษร');
  const ref = getFirestore().collection(collectionNames.supportTickets).doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบเรื่องนี้');
  const caller = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const roles = caller.get('roles');
  const list = Array.isArray(roles) ? roles : [];
  const ticketBranch = typeof snap.get('branchId') === 'string' && snap.get('branchId') ? snap.get('branchId') as string : null;
  if (!canModerateBranch({
    isHqAdmin: await callerIsPurgeAdmin(uid, token),
    isBranchAdmin: list.includes('branch_admin'),
    assignedBranchId: typeof caller.get('assignedBranchId') === 'string' ? caller.get('assignedBranchId') as string : null,
    branchId: ticketBranch,
  })) {
    throw new HttpsError('permission-denied', 'ตอบได้เฉพาะเรื่องในสาขาของตัวเอง');
  }
  await ref.update({
    adminReply,
    repliedAt: new Date().toISOString(),
    status,
  });
  return { ok: true };
});
