import { describe, expect, it } from 'vitest';
import {
  RESERVATION_MS,
  cancelledOrderPatch,
  classifyProductLock,
  expiredOrderPatch,
  isReservationExpired,
  reservationDeadlineIso,
  reservedProductPatch,
  shouldReleaseReservedOrder,
  shouldUnlockProductForOrder,
  unlockedProductPatch,
} from './orderLock';

const now = Date.parse('2026-12-13T12:00:00.000Z');

describe('15 minute reservation lock', () => {
  it('holds a product until the deadline and releases at that instant', () => {
    const until = reservationDeadlineIso(now);
    expect(Date.parse(until) - now).toBe(RESERVATION_MS);
    expect(Date.parse(until) - now).toBe(15 * 60 * 1000);
    expect(classifyProductLock({ status: 'RESERVED', reservedUntil: until, nowMs: now + RESERVATION_MS - 1 })).toBe('HELD');
    expect(isReservationExpired(until, now + RESERVATION_MS - 1)).toBe(false);
    expect(classifyProductLock({ status: 'RESERVED', reservedUntil: until, nowMs: now + RESERVATION_MS })).toBe('EXPIRED_HOLD');
    expect(shouldReleaseReservedOrder('RESERVED', until, now + RESERVATION_MS)).toBe(true);
  });

  it('does not unlock a live hold, and does unlock the matching order after it expires', () => {
    const until = reservationDeadlineIso(now);
    const product = { status: 'RESERVED', reservedOrderId: 'order-1' };
    expect(shouldUnlockProductForOrder(product, 'order-1')).toBe(true);
    expect(shouldUnlockProductForOrder(product, 'order-2')).toBe(false);
    expect(shouldReleaseReservedOrder('RESERVED', until, now)).toBe(false);
    expect(shouldReleaseReservedOrder('PAID', until, now + RESERVATION_MS)).toBe(false);
    expect(classifyProductLock({ status: 'ACTIVE', reservedUntil: until, nowMs: now + RESERVATION_MS })).toBe('FREE');
    expect(classifyProductLock({ status: 'SOLD', reservedUntil: null, nowMs: now })).toBe('UNAVAILABLE');
  });

  it('treats a missing deadline as expired and writes the unlock patches', () => {
    expect(isReservationExpired(null, now)).toBe(true);
    expect(isReservationExpired('not-a-date', now)).toBe(true);
    const nowIso = '2026-12-13T12:15:00.000Z';
    expect(expiredOrderPatch(nowIso)).toEqual({ status: 'EXPIRED', updatedAt: nowIso });
    expect(cancelledOrderPatch(nowIso)).toEqual({ status: 'CANCELLED', updatedAt: nowIso });
    expect(unlockedProductPatch(nowIso)).toEqual({
      status: 'ACTIVE',
      reservedOrderId: null,
      reservedUntil: null,
      updatedAt: nowIso,
    });
    expect(reservedProductPatch('order-9', nowIso, nowIso).status).toBe('RESERVED');
  });
});
