import { type DocumentData, type DocumentReference, type Firestore, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  buyerCancelBeforePickupDecision,
  buyerCancelPlan,
  collectionNames,
  inspectText,
  tripAfterRemovingOrder,
} from '@local2hand/shared';
import './admin';
import { readOrderId } from './slipImage';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function money(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function reasonOf(data: unknown): string {
  const raw = data && typeof data === 'object' ? (data as { reason?: unknown }).reason : null;
  if (raw === undefined || raw === null || raw === '') return 'ผู้ซื้อยกเลิกก่อนรถเข้ารับ';
  if (typeof raw !== 'string') throw new HttpsError('invalid-argument', 'เหตุผลไม่ถูกต้อง');
  const note = raw.trim();
  if (note.length > 200) throw new HttpsError('invalid-argument', 'เหตุผลยาวเกิน 200 ตัวอักษร');
  if (!inspectText(note).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในเหตุผล');
  return note || 'ผู้ซื้อยกเลิกก่อนรถเข้ารับ';
}

function ledgerRef(db: Firestore, orderId: string, suffix: string) {
  return db.collection(collectionNames.ledgerEntries).doc(`${orderId}__${suffix}`);
}

function stopsOf(value: unknown): Array<Record<string, unknown> & { orderId: string; userId: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    if (typeof row.orderId !== 'string' || typeof row.userId !== 'string') return [];
    return [row as Record<string, unknown> & { orderId: string; userId: string }];
  });
}

export const cancelPaidOrderBeforePickup = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const reason = reasonOf(request.data);
  const db = getFirestore();
  const result = await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const order = await tx.get(orderRef);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = order.data() ?? {};
    if (data.buyerId !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ซื้อของออเดอร์นี้');
    const tripId = text(data.deliveryTripId);
    const tripRef = tripId ? db.collection(collectionNames.deliveryTrips).doc(tripId) : null;
    const trip = tripRef ? await tx.get(tripRef) : null;
    const productId = text(data.productId);
    const productRef = productId ? db.collection(collectionNames.products).doc(productId) : null;
    const product = productRef ? await tx.get(productRef) : null;
    const sellerLedger = await tx.get(ledgerRef(db, orderId, 'seller_payable'));
    const companyLedger = await tx.get(ledgerRef(db, orderId, 'company_revenue'));
    const refundLedger = await tx.get(ledgerRef(db, orderId, 'buyer_refund'));
    const tripStatus = trip?.exists ? text(trip.get('status')) : null;
    const decision = buyerCancelBeforePickupDecision({
      orderStatus: text(data.status),
      tripStatus: tripStatus || null,
    });
    if (!decision.ok) throw new HttpsError('failed-precondition', decision.message);
    if (text(data.payoutBatchId) || text(data.settledAt)) {
      throw new HttpsError('failed-precondition', 'ออเดอร์นี้เข้าคิวโอนแล้ว');
    }
    const nowIso = new Date().toISOString();
    const branchId = text(data.branchId) || null;
    const plan = buyerCancelPlan(money(data.totalBuyerPay));
    const party = { buyerId: text(data.buyerId), sellerId: text(data.sellerId) };
    tx.update(orderRef, {
      status: plan.orderStatus,
      buyerRefundAmount: plan.buyerRefundAmount,
      buyerCancelReason: reason,
      deliveryTripId: null,
      driverId: null,
      payoutEligibleAt: null,
      updatedAt: nowIso,
    });
    if (product?.exists && productRef) {
      const reserved = product.get('reservedOrderId');
      const status = product.get('status');
      if (status === 'SOLD' || status === 'RESERVED' || reserved === orderId) {
        tx.update(productRef, {
          status: plan.productStatus,
          reservedOrderId: null,
          reservedUntil: null,
          updatedAt: nowIso,
        });
      }
    }
    if (trip?.exists && tripRef && tripStatus === 'PLANNED') {
      const orderIds = Array.isArray(trip.get('orderIds'))
        ? trip.get('orderIds').filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const participantIds = Array.isArray(trip.get('participantIds'))
        ? trip.get('participantIds').filter((id: unknown): id is string => typeof id === 'string')
        : [];
      const next = tripAfterRemovingOrder({
        orderIds,
        participantIds,
        stops: stopsOf(trip.get('stops')),
      }, orderId);
      tx.update(tripRef, {
        orderIds: next.orderIds,
        participantIds: next.participantIds,
        stops: next.stops,
        status: next.empty ? 'CANCELLED' : 'PLANNED',
        updatedAt: nowIso,
      });
    }
    const stamp = (ref: DocumentReference, existing: DocumentData | undefined, type: string, amount: number) => {
      const createdAt = typeof existing?.createdAt === 'string' ? existing.createdAt : nowIso;
      tx.set(ref, {
        orderId,
        branchId,
        ...party,
        type,
        amount,
        currency: 'THB',
        status: amount === 0 ? 'SETTLED' : 'PENDING',
        transRef: text((data.payment as { transRef?: unknown } | undefined)?.transRef) || `cancel:${orderId}`,
        createdAt,
        updatedAt: nowIso,
      }, { merge: true });
    };
    stamp(sellerLedger.ref, sellerLedger.data(), 'SELLER_PAYABLE', plan.sellerPayable);
    stamp(companyLedger.ref, companyLedger.data(), 'COMPANY_REVENUE', plan.companyRevenue);
    stamp(refundLedger.ref, refundLedger.data(), 'BUYER_REFUND_PAYABLE', plan.buyerRefundPayable);
    return { orderId, status: plan.orderStatus, buyerRefundAmount: plan.buyerRefundAmount };
  });
  return result;
});
