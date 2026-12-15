import { describe, expect, it } from 'vitest';
import { STANDARD_IMAGE_MAX_BYTES } from './mediaPolicy';
import {
  SUPPORT_ATTACHMENT_MAX,
  SUPPORT_ATTACHMENT_MAX_BYTES,
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_STATUS_LABEL,
  isSupportCategory,
  isSupportReplyStatus,
  isSupportTicketStatus,
  readSupportTicket,
  supportAttachmentUrlsAccepted,
  supportImageWithinCap,
  supportTicketIdAccepted,
} from './supportTicket';

const TICKET = 'ticket_01';

function downloadUrl(path: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/local2hand.firebasestorage.app/o/${encodeURIComponent(path)}?alt=media&token=abc`;
}

function ticket(extra: Record<string, unknown> = {}) {
  return {
    uid: 'buyer-1',
    role: 'buyer',
    category: 'ORDER_PAYMENT',
    orderId: 'order-1',
    subject: 'สลิปไม่ผ่าน',
    message: 'โอนแล้วแต่สถานะยังไม่เปลี่ยน',
    attachmentUrls: [],
    status: 'OPEN',
    adminReply: null,
    repliedAt: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    ...extra,
  };
}

describe('support ticket attachments', () => {
  it('caps each photo at 500 KB and allows 0–2 images in the ticket folder', () => {
    expect(SUPPORT_ATTACHMENT_MAX_BYTES).toBe(500 * 1024);
    expect(SUPPORT_ATTACHMENT_MAX_BYTES).toBe(STANDARD_IMAGE_MAX_BYTES);
    expect(SUPPORT_ATTACHMENT_MAX).toBe(2);
    expect(supportImageWithinCap(0)).toBe(true);
    expect(supportImageWithinCap(500 * 1024)).toBe(true);
    expect(supportImageWithinCap(500 * 1024 + 1)).toBe(false);
    expect(supportImageWithinCap(-1)).toBe(false);
    expect(supportImageWithinCap(1.5)).toBe(false);

    const first = downloadUrl(`support_attachments/${TICKET}/a.jpg`);
    const second = downloadUrl(`support_attachments/${TICKET}/b.jpg`);
    expect(supportAttachmentUrlsAccepted([], TICKET)).toBe(true);
    expect(supportAttachmentUrlsAccepted([first], TICKET)).toBe(true);
    expect(supportAttachmentUrlsAccepted([first, second], TICKET)).toBe(true);
    expect(supportAttachmentUrlsAccepted([first, second, downloadUrl(`support_attachments/${TICKET}/c.jpg`)], TICKET)).toBe(false);
    expect(supportAttachmentUrlsAccepted([first, first], TICKET)).toBe(false);
    expect(supportAttachmentUrlsAccepted([downloadUrl('claim_evidence/order-1/a.jpg')], TICKET)).toBe(false);
    expect(supportAttachmentUrlsAccepted([downloadUrl('products/seller/item/0.jpg')], TICKET)).toBe(false);
    expect(supportAttachmentUrlsAccepted([first], 'short')).toBe(false);
    expect(supportAttachmentUrlsAccepted([first], 'other_ticket_id')).toBe(false);
    expect(supportTicketIdAccepted(TICKET)).toBe(true);
    expect(supportTicketIdAccepted('abc')).toBe(false);
    expect(supportTicketIdAccepted('ticket/1')).toBe(false);
  });

  it('keeps reply statuses off OPEN and reads a stored ticket', () => {
    expect(isSupportCategory('EV_DELIVERY')).toBe(true);
    expect(isSupportCategory('OTHER')).toBe(false);
    expect(isSupportTicketStatus('OPEN')).toBe(true);
    expect(isSupportReplyStatus('OPEN')).toBe(false);
    expect(isSupportReplyStatus('RESOLVED')).toBe(true);
    expect(SUPPORT_CATEGORY_LABEL.GENERAL).toBe('เรื่องทั่วไป');
    expect(SUPPORT_STATUS_LABEL.RESOLVED).toBe('ปิดแล้ว');

    const stored = readSupportTicket(ticket({
      attachmentUrls: [downloadUrl(`support_attachments/${TICKET}/a.jpg`)],
    }));
    expect(stored?.status).toBe('OPEN');
    expect(stored?.attachmentUrls).toHaveLength(1);
    expect(readSupportTicket(ticket({ status: 'CLOSED' }))).toBeNull();
    expect(readSupportTicket(ticket({
      attachmentUrls: [
        downloadUrl(`support_attachments/${TICKET}/a.jpg`),
        downloadUrl(`support_attachments/${TICKET}/b.jpg`),
        downloadUrl(`support_attachments/${TICKET}/c.jpg`),
      ],
    }))).toBeNull();
    expect(readSupportTicket(ticket({ adminReply: 'รับเรื่องแล้ว', repliedAt: '2026-12-14T01:00:00.000Z', status: 'IN_PROGRESS' }))?.adminReply).toBe('รับเรื่องแล้ว');
  });
});
