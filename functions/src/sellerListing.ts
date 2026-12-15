import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  collectionNames,
  inspectText,
  listingPriceAccepted,
  roundThb,
  sellerListingEditDenial,
} from '@local2hand/shared';
import './admin';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const };
const ID = /^[A-Za-z0-9_-]{1,128}$/;

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function productIdOf(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const productId = (data as { productId?: unknown }).productId;
  if (typeof productId !== 'string' || !ID.test(productId)) throw new HttpsError('invalid-argument', 'รหัสสินค้าไม่ถูกต้อง');
  return productId;
}

function reasonOf(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const reason = (data as { reason?: unknown }).reason;
  if (typeof reason !== 'string') throw new HttpsError('invalid-argument', 'ระบุเหตุผล');
  const note = reason.trim();
  if (note.length < 2 || note.length > 200) throw new HttpsError('invalid-argument', 'เหตุผลต้องมี 2 ถึง 200 ตัวอักษร');
  if (!inspectText(note).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในเหตุผล');
  return note;
}

export const updateMyProductPrice = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const productId = productIdOf(request.data);
  const raw = request.data && typeof request.data === 'object' ? (request.data as { price?: unknown }).price : null;
  if (typeof raw !== 'number' || !listingPriceAccepted(raw)) {
    throw new HttpsError('invalid-argument', 'ราคาต้องมากกว่า 0');
  }
  const price = roundThb(raw);
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const ref = db.collection(collectionNames.products).doc(productId);
    const product = await tx.get(ref);
    if (!product.exists) throw new HttpsError('not-found', 'ไม่พบสินค้า');
    if (product.get('sellerId') !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ขายเจ้าของสินค้า');
    const denial = sellerListingEditDenial(typeof product.get('status') === 'string' ? product.get('status') as string : '');
    if (denial) throw new HttpsError('failed-precondition', denial);
    tx.update(ref, { price, updatedAt: new Date().toISOString() });
  });
  return { productId, price };
});

export const cancelMyProductListing = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const productId = productIdOf(request.data);
  const reason = reasonOf(request.data);
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const ref = db.collection(collectionNames.products).doc(productId);
    const product = await tx.get(ref);
    if (!product.exists) throw new HttpsError('not-found', 'ไม่พบสินค้า');
    if (product.get('sellerId') !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ขายเจ้าของสินค้า');
    const denial = sellerListingEditDenial(typeof product.get('status') === 'string' ? product.get('status') as string : '');
    if (denial) throw new HttpsError('failed-precondition', denial);
    tx.update(ref, {
      status: 'CANCELLED_BY_SELLER',
      listingCancelReason: reason,
      updatedAt: new Date().toISOString(),
    });
  });
  return { productId, status: 'CANCELLED_BY_SELLER' as const };
});
