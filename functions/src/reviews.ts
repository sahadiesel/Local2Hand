import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  collectionNames,
  inspectText,
  ratingAccepted,
  readSellerStats,
  recordReview,
  sellerReviewDenial,
} from '@local2hand/shared';
import './admin';
import { readOrderId } from './slipImage';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const };

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export const submitSellerReview = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const raw = request.data && typeof request.data === 'object' ? request.data as { rating?: unknown; comment?: unknown } : {};
  if (typeof raw.rating !== 'number' || !ratingAccepted(raw.rating)) {
    throw new HttpsError('invalid-argument', 'ให้คะแนน 1 ถึง 5');
  }
  const comment = typeof raw.comment === 'string' ? raw.comment.trim() : '';
  if (comment.length > 300) throw new HttpsError('invalid-argument', 'ความคิดเห็นยาวเกิน 300 ตัวอักษร');
  if (comment && !inspectText(comment).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในความคิดเห็น');
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const reviewRef = db.collection(collectionNames.reviews).doc(orderId);
    const order = await tx.get(orderRef);
    const review = await tx.get(reviewRef);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const sellerUid = text(order.get('sellerId'));
    const sellerRef = db.collection(collectionNames.users).doc(sellerUid);
    const seller = await tx.get(sellerRef);
    const denial = sellerReviewDenial({
      orderStatus: text(order.get('status')),
      alreadyReviewed: review.exists,
      isBuyer: order.get('buyerId') === uid,
    });
    if (denial === 'เฉพาะผู้ซื้อของออเดอร์นี้') throw new HttpsError('permission-denied', denial);
    if (denial) throw new HttpsError('failed-precondition', denial);
    const nowIso = new Date().toISOString();
    const branchId = text(order.get('branchId')) || null;
    tx.set(reviewRef, {
      orderId,
      productId: text(order.get('productId')),
      buyerUid: uid,
      sellerUid,
      branchId,
      rating: raw.rating,
      comment,
      createdAt: nowIso,
    });
    if (seller.exists) {
      tx.set(sellerRef, {
        sellerStats: recordReview(readSellerStats(seller.get('sellerStats')), raw.rating as number),
        updatedAt: nowIso,
      }, { merge: true });
    }
  });
  return { orderId, rating: raw.rating };
});
