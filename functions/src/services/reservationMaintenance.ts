import { type Firestore } from 'firebase-admin/firestore';
import { collectionNames } from '@local2hand/shared';
import {
  expiredOrderPatch,
  shouldReleaseReservedOrder,
  shouldUnlockProductForOrder,
  unlockedProductPatch,
} from './orderLock';

/** Expires one overdue RESERVED order and unlocks the product when it still points at that order. */
export async function releaseOneExpiredOrder(db: Firestore, orderId: string, nowMs: number): Promise<boolean> {
  const nowIso = new Date(nowMs).toISOString();
  return db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const orderSnap = await tx.get(orderRef);
    const data = orderSnap.data();
    if (!orderSnap.exists || !data || !shouldReleaseReservedOrder(data.status, data.reservedUntil, nowMs)) {
      return false;
    }
    const productId = typeof data.productId === 'string' ? data.productId : '';
    const productRef = productId ? db.collection(collectionNames.products).doc(productId) : null;
    const productSnap = productRef ? await tx.get(productRef) : null;
    tx.update(orderRef, expiredOrderPatch(nowIso));
    if (productRef && shouldUnlockProductForOrder(productSnap?.data(), orderId)) {
      tx.update(productRef, unlockedProductPatch(nowIso));
    }
    return true;
  });
}

/** Scheduled sweep. Equality on status uses the automatic index; the deadline is filtered here. */
export async function releaseExpiredReservations(db: Firestore, nowMs: number): Promise<number> {
  const snap = await db.collection(collectionNames.orders).where('status', '==', 'RESERVED').limit(200).get();
  let released = 0;
  for (const docSnap of snap.docs) {
    if (!shouldReleaseReservedOrder(docSnap.get('status'), docSnap.get('reservedUntil'), nowMs)) continue;
    try {
      const did = await releaseOneExpiredOrder(db, docSnap.id, nowMs);
      if (did) released += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown';
      console.error('releaseExpiredOrders skipped one order', { orderId: docSnap.id, message });
    }
  }
  return released;
}
