import { toEpochMs } from '../time';

/** Checkout hold. The buyer pays before this instant; at this instant the hold is over. */
export const RESERVATION_MS = 15 * 60 * 1000;

export function reservationDeadlineIso(nowMs: number): string {
  return new Date(nowMs + RESERVATION_MS).toISOString();
}

/** A missing or unreadable deadline is treated as already over so a product cannot stay locked. */
export function isReservationExpired(reservedUntil: unknown, nowMs: number): boolean {
  const ms = toEpochMs(reservedUntil);
  if (ms === null) return true;
  return nowMs >= ms;
}

export type ProductLockState = 'FREE' | 'HELD' | 'EXPIRED_HOLD' | 'UNAVAILABLE';

export function classifyProductLock(input: {
  status: unknown;
  reservedUntil: unknown;
  nowMs: number;
}): ProductLockState {
  if (input.status === 'ACTIVE') return 'FREE';
  if (input.status === 'RESERVED') {
    return isReservationExpired(input.reservedUntil, input.nowMs) ? 'EXPIRED_HOLD' : 'HELD';
  }
  return 'UNAVAILABLE';
}

export function shouldReleaseReservedOrder(status: unknown, reservedUntil: unknown, nowMs: number): boolean {
  return status === 'RESERVED' && isReservationExpired(reservedUntil, nowMs);
}

export function shouldUnlockProductForOrder(
  product: { status?: unknown; reservedOrderId?: unknown } | null | undefined,
  orderId: string,
): boolean {
  return Boolean(product && product.status === 'RESERVED' && product.reservedOrderId === orderId);
}

export function expiredOrderPatch(nowIso: string) {
  return { status: 'EXPIRED' as const, updatedAt: nowIso };
}

export function cancelledOrderPatch(nowIso: string) {
  return { status: 'CANCELLED' as const, updatedAt: nowIso };
}

export function unlockedProductPatch(nowIso: string) {
  return {
    status: 'ACTIVE' as const,
    reservedOrderId: null,
    reservedUntil: null,
    updatedAt: nowIso,
  };
}

export function reservedProductPatch(orderId: string, reservedUntil: string, nowIso: string) {
  return {
    status: 'RESERVED' as const,
    reservedOrderId: orderId,
    reservedUntil,
    updatedAt: nowIso,
  };
}
