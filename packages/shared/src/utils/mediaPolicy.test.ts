import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MEDIA_RETENTION_DAYS,
  DROPOFF_PROOF_MAX,
  DROPOFF_PROOF_MIN,
  KYC_IMAGES_PER_DOCUMENT,
  MS_PER_DAY,
  PICKUP_PROOF_MAX,
  PICKUP_PROOF_MIN,
  PRODUCT_PHOTO_MAX,
  PRODUCT_PHOTO_MIN,
  SLIP_IMAGE_MAX_BYTES,
  STANDARD_IMAGE_MAX_BYTES,
  countInRange,
  isProtectedMediaPath,
  isPurgeableMediaPath,
  pathsSafeToDelete,
  productOutcomeAllowsPurge,
  productPurgePaths,
  proofUrlsAccepted,
  retentionDaysAllowed,
  storagePathFromDownloadUrl,
  tripPurgePaths,
} from './mediaPolicy';

const DAY = MS_PER_DAY;
const NOW = 40 * DAY;

function downloadUrl(path: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/local2hand.firebasestorage.app/o/${encodeURIComponent(path)}?alt=media&token=abc`;
}

describe('image size and count', () => {
  it('keeps catalog photos at 500 KB and slips at 1 MB', () => {
    expect(STANDARD_IMAGE_MAX_BYTES).toBe(500 * 1024);
    expect(SLIP_IMAGE_MAX_BYTES).toBe(1024 * 1024);
    expect(SLIP_IMAGE_MAX_BYTES).toBeGreaterThan(STANDARD_IMAGE_MAX_BYTES);
  });

  it('accepts 2–5 product photos, 2–3 pickup proofs, and 1–2 drop-off proofs', () => {
    expect(countInRange(1, PRODUCT_PHOTO_MIN, PRODUCT_PHOTO_MAX)).toBe(false);
    expect(countInRange(2, PRODUCT_PHOTO_MIN, PRODUCT_PHOTO_MAX)).toBe(true);
    expect(countInRange(5, PRODUCT_PHOTO_MIN, PRODUCT_PHOTO_MAX)).toBe(true);
    expect(countInRange(6, PRODUCT_PHOTO_MIN, PRODUCT_PHOTO_MAX)).toBe(false);
    expect(countInRange(2, PICKUP_PROOF_MIN, PICKUP_PROOF_MAX)).toBe(true);
    expect(countInRange(1, PICKUP_PROOF_MIN, PICKUP_PROOF_MAX)).toBe(false);
    expect(countInRange(4, PICKUP_PROOF_MIN, PICKUP_PROOF_MAX)).toBe(false);
    expect(countInRange(1, DROPOFF_PROOF_MIN, DROPOFF_PROOF_MAX)).toBe(true);
    expect(countInRange(2, DROPOFF_PROOF_MIN, DROPOFF_PROOF_MAX)).toBe(true);
    expect(countInRange(3, DROPOFF_PROOF_MIN, DROPOFF_PROOF_MAX)).toBe(false);
    expect(KYC_IMAGES_PER_DOCUMENT).toBe(1);
  });

  it('accepts proof URLs only under the expected trip prefix', () => {
    const prefix = 'trip_proofs/trip-1/order-1/pickup/';
    const urls = [downloadUrl(`${prefix}a.jpg`), downloadUrl(`${prefix}b.jpg`)];
    expect(proofUrlsAccepted(urls, prefix, 2, 3)).toBe(true);
    expect(proofUrlsAccepted(urls, 'trip_proofs/trip-1/order-1/dropoff/', 2, 3)).toBe(false);
    expect(proofUrlsAccepted([downloadUrl('order_slips/order-1/slip.jpg'), downloadUrl(`${prefix}b.jpg`)], prefix, 2, 3)).toBe(false);
  });
});

describe('30-day photo purge', () => {
  it('never treats slips or KYC files as deletable', () => {
    expect(isProtectedMediaPath('order_slips/order-1/slip.jpg')).toBe(true);
    expect(isProtectedMediaPath('/kyc_docs/uid/national-id.jpg')).toBe(true);
    expect(isPurgeableMediaPath('order_slips/order-1/slip.jpg')).toBe(false);
    expect(isPurgeableMediaPath('kyc_docs/uid/bank-book.jpg')).toBe(false);
    expect(() => pathsSafeToDelete(['order_slips/order-1/slip.jpg'])).toThrow(/slip/i);
    expect(() => pathsSafeToDelete(['kyc_docs/uid/national-id.jpg'])).toThrow(/KYC/);
    expect(() => pathsSafeToDelete(['products/seller/item/0.jpg', 'order_slips/order-1/slip.jpg'])).toThrow(/slip/i);
    expect(pathsSafeToDelete(['products/seller/item/0.jpg', 'trip_proofs/trip/order/pickup/0.jpg'])).toEqual([
      'products/seller/item/0.jpg',
      'trip_proofs/trip/order/pickup/0.jpg',
    ]);
  });

  it('keeps payout slips and refund slips out of purgeOldMedia', () => {
    expect(isProtectedMediaPath('payout_slips/batch-1/slip.jpg')).toBe(true);
    expect(isProtectedMediaPath('refund_slips/order-1/slip.jpg')).toBe(true);
    expect(isPurgeableMediaPath('payout_slips/batch-1/slip.jpg')).toBe(false);
    expect(isPurgeableMediaPath('refund_slips/order-1/slip.jpg')).toBe(false);
    expect(isPurgeableMediaPath('claim_evidence/order-1/a.jpg')).toBe(false);
    expect(isProtectedMediaPath('support_attachments/ticket_01/a.jpg')).toBe(true);
    expect(isProtectedMediaPath('login_banner/current.jpg')).toBe(true);
    expect(isPurgeableMediaPath('login_banner/current.jpg')).toBe(false);
    expect(() => pathsSafeToDelete(['login_banner/current.jpg'])).toThrow(/login banner/i);
    expect(isPurgeableMediaPath('support_attachments/ticket_01/a.jpg')).toBe(false);
    expect(() => pathsSafeToDelete(['support_attachments/ticket_01/a.jpg'])).toThrow(/support attachment/i);
    expect(() => pathsSafeToDelete(['payout_slips/batch-1/slip.jpg'])).toThrow(/payout slip/i);
    expect(() => pathsSafeToDelete(['refund_slips/order-1/slip.jpg'])).toThrow(/refund slip/i);
    expect(() => pathsSafeToDelete(['claim_evidence/order-1/a.jpg'])).toThrow(/unknown/i);
    expect(() => pathsSafeToDelete(['products/seller/item/0.jpg', 'payout_slips/batch-1/slip.jpg'])).toThrow(/payout slip/i);
  });

  it('decodes a download URL and refuses a path that escapes the bucket prefix', () => {
    expect(storagePathFromDownloadUrl(downloadUrl('products/seller/item/0.jpg'))).toBe('products/seller/item/0.jpg');
    expect(storagePathFromDownloadUrl(downloadUrl('order_slips/order-1/slip.jpg'))).toBe('order_slips/order-1/slip.jpg');
    expect(storagePathFromDownloadUrl('https://example.com/not-storage.jpg')).toBeNull();
    expect(isPurgeableMediaPath('products/../order_slips/order-1/slip.jpg')).toBe(false);
  });

  it('lists a sold product only after the retention window, and never a live listing', () => {
    const photoUrls = [downloadUrl('products/seller/item/0.jpg'), downloadUrl('products/seller/item/1.jpg')];
    expect(productPurgePaths({
      productStatus: 'SOLD',
      orderStatus: 'DELIVERED',
      imagesPurgedAt: null,
      photoUrls,
      anchorMs: NOW - 30 * DAY,
      nowMs: NOW,
      retentionDays: 30,
    })).toEqual(['products/seller/item/0.jpg', 'products/seller/item/1.jpg']);
    expect(productPurgePaths({
      productStatus: 'SOLD',
      orderStatus: 'DELIVERED',
      imagesPurgedAt: null,
      photoUrls,
      anchorMs: NOW - 29 * DAY,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
    expect(productOutcomeAllowsPurge('ACTIVE', 'CANCELLED')).toBe(false);
    expect(productPurgePaths({
      productStatus: 'ACTIVE',
      orderStatus: 'CANCELLED',
      imagesPurgedAt: null,
      photoUrls,
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
    expect(productPurgePaths({
      productStatus: 'SOLD',
      orderStatus: 'DELIVERED',
      imagesPurgedAt: null,
      photoUrls: [downloadUrl('order_slips/order-1/slip.jpg')],
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
    expect(productPurgePaths({
      productStatus: 'SOLD',
      orderStatus: 'DELIVERED',
      imagesPurgedAt: null,
      photoUrls: [downloadUrl('kyc_docs/uid/national-id.jpg')],
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
    expect(productPurgePaths({
      productStatus: 'REJECTED',
      orderStatus: null,
      imagesPurgedAt: null,
      photoUrls,
      anchorMs: NOW - 31 * DAY,
      nowMs: NOW,
      retentionDays: 30,
    })).toHaveLength(2);
    expect(productPurgePaths({
      productStatus: 'SOLD',
      orderStatus: 'PAID',
      imagesPurgedAt: null,
      photoUrls,
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
  });

  it('lists finished trip proofs and skips a trip that is still running', () => {
    const proofUrls = [downloadUrl('trip_proofs/trip-1/order-1/dropoff/0.jpg')];
    expect(tripPurgePaths({
      tripStatus: 'COMPLETED',
      imagesPurgedAt: null,
      proofUrls,
      anchorMs: NOW - 30 * DAY,
      nowMs: NOW,
      retentionDays: 30,
    })).toEqual(['trip_proofs/trip-1/order-1/dropoff/0.jpg']);
    expect(tripPurgePaths({
      tripStatus: 'IN_PROGRESS',
      imagesPurgedAt: null,
      proofUrls,
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
    expect(tripPurgePaths({
      tripStatus: 'COMPLETED',
      imagesPurgedAt: '2026-01-01T00:00:00.000Z',
      proofUrls,
      anchorMs: 0,
      nowMs: NOW,
      retentionDays: 30,
    })).toBeNull();
  });

  it('allows a retention window under 30 days only in test mode', () => {
    expect(retentionDaysAllowed(DEFAULT_MEDIA_RETENTION_DAYS, false)).toBe(true);
    expect(retentionDaysAllowed(29, false)).toBe(false);
    expect(retentionDaysAllowed(0, true)).toBe(true);
    expect(retentionDaysAllowed(0, false)).toBe(false);
    expect(retentionDaysAllowed(1.5, true)).toBe(false);
  });
});
