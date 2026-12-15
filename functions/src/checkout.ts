import { type DocumentData, type Firestore, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  businessRulesPath,
  collectionNames,
  emptyOrderClaim,
  inspectText,
  checkoutBranchDecision,
  parseBusinessRules,
  readBranchLocator,
  privateProfilePath,
  quoteOrder,
  readPrivateProfile,
  type BranchLocator,
  type BusinessRules,
  type GeoPoint,
  type ItemSize,
  type PriceQuote,
} from '@local2hand/shared';
import './admin';
import { readOrderId } from './slipImage';
import {
  buildPaymentQr,
  presentBuyerQuote,
  quoteFromStoredOrder,
  toCheckoutSession,
  type CheckoutSession,
} from './services/checkoutView';
import {
  cancelledOrderPatch,
  classifyProductLock,
  expiredOrderPatch,
  reservationDeadlineIso,
  reservedProductPatch,
  shouldReleaseReservedOrder,
  unlockedProductPatch,
} from './services/orderLock';
import { releaseExpiredReservations } from './services/reservationMaintenance';
import { RoutesRequestError, computeDrivingDistanceKm, type DrivingDistance } from './services/routesService';
import { readSlipConfig } from './services/slipVerifier';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };
const PRODUCT_ID = /^[A-Za-z0-9_-]{1,128}$/;

interface CatalogItem {
  sellerId: string;
  title: string;
  price: number;
  size: ItemSize;
  photoUrl: string | null;
  status: string;
  branchId: string | null;
  reservedUntil: unknown;
  reservedOrderId: string | null;
}

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function readProductId(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const productId = (data as { productId?: unknown }).productId;
  if (typeof productId !== 'string' || !PRODUCT_ID.test(productId)) {
    throw new HttpsError('invalid-argument', 'productId ไม่ถูกต้อง');
  }
  return productId;
}

function readCatalogItem(data: DocumentData | undefined): CatalogItem | null {
  if (!data || typeof data.sellerId !== 'string' || !data.sellerId) return null;
  if (typeof data.price !== 'number' || !Number.isFinite(data.price) || data.price < 0) return null;
  if (data.size !== 'S' && data.size !== 'M' && data.size !== 'L') return null;
  const photos = data.photoUrls;
  const first = Array.isArray(photos) ? photos[0] : null;
  return {
    sellerId: data.sellerId,
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 200) : 'สินค้า',
    price: data.price,
    size: data.size,
    photoUrl: typeof first === 'string' && /^https:\/\//.test(first) ? first : null,
    status: typeof data.status === 'string' ? data.status : '',
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    reservedUntil: data.reservedUntil,
    reservedOrderId: typeof data.reservedOrderId === 'string' ? data.reservedOrderId : null,
  };
}

function requirePin(data: unknown, who: 'buyer' | 'seller'): GeoPoint {
  const profile = readPrivateProfile(data);
  if (!profile.location) {
    throw new HttpsError(
      'failed-precondition',
      who === 'buyer' ? 'บันทึกพิกัดในข้อมูลส่วนตัวก่อนสั่งซื้อ' : 'ผู้ขายยังไม่ได้ปักหมุดในพื้นที่ให้บริการ',
    );
  }
  return { lat: profile.location.lat, lng: profile.location.lng };
}

function readBranches(docs: readonly { id: string; data: () => DocumentData | undefined }[]): BranchLocator[] {
  return docs.flatMap((item) => {
    const branch = readBranchLocator(item.id, item.data());
    return branch ? [branch] : [];
  });
}

function requireSameBranch(input: {
  productBranchId: string | null;
  buyer: GeoPoint;
  seller: GeoPoint;
  branches: readonly BranchLocator[];
}): string {
  const decision = checkoutBranchDecision({
    productBranchId: input.productBranchId,
    buyerLat: input.buyer.lat,
    buyerLng: input.buyer.lng,
    sellerLat: input.seller.lat,
    sellerLng: input.seller.lng,
    branches: input.branches,
  });
  if (!decision.ok) throw new HttpsError('failed-precondition', decision.message);
  return decision.branchId;
}

function samePoint(left: GeoPoint, right: GeoPoint): boolean {
  return left.lat === right.lat && left.lng === right.lng;
}

async function loadRules(db: Firestore): Promise<BusinessRules> {
  const snap = await db.doc(businessRulesPath()).get();
  return parseBusinessRules(snap.exists ? snap.data() : undefined);
}

function mockSlipsEnabled(): boolean {
  try {
    return readSlipConfig().provider === 'mock';
  } catch {
    return false;
  }
}

async function drivingQuote(input: {
  origin: GeoPoint;
  destination: GeoPoint;
  itemPrice: number;
  size: ItemSize;
  rules: BusinessRules;
}): Promise<{ distance: DrivingDistance; quote: PriceQuote }> {
  let distance: DrivingDistance;
  try {
    distance = await computeDrivingDistanceKm(input.origin, input.destination);
  } catch (error) {
    if (error instanceof RoutesRequestError) {
      throw new HttpsError('failed-precondition', 'คำนวณระยะทางไม่สำเร็จ ลองใหม่อีกครั้ง');
    }
    throw error;
  }
  let quote: PriceQuote;
  try {
    quote = quoteOrder(input.itemPrice, distance.distanceKm, input.size, input.rules);
  } catch {
    throw new HttpsError('failed-precondition', 'คำนวณราคาไม่สำเร็จ');
  }
  if (quote.sellerNet < 0) throw new HttpsError('failed-precondition', 'ราคาสินค้าต่ำกว่าค่าคอมขั้นต่ำ');
  return { distance, quote };
}

function emptyPayment() {
  return {
    transRef: null,
    slipTime: null,
    receiverRef: null,
    receiverName: null,
    provider: null,
    verifiedAt: null,
  };
}

function sessionOrThrow(orderId: string, data: Record<string, unknown> | undefined): CheckoutSession {
  const session = toCheckoutSession(orderId, data ?? {});
  if (!session) throw new HttpsError('internal', 'อ่านข้อมูลการจองไม่สำเร็จ');
  return session;
}

function readPickup(data: unknown): { windowText: string; note: string } {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const windowText = (data as { windowText?: unknown }).windowText;
  const note = (data as { note?: unknown }).note;
  if (typeof windowText !== 'string') throw new HttpsError('invalid-argument', 'ระบุช่วงเวลาที่สะดวก');
  const windowTrim = windowText.trim();
  const noteTrim = typeof note === 'string' ? note.trim() : '';
  if (windowTrim.length < 2 || windowTrim.length > 80) {
    throw new HttpsError('invalid-argument', 'ระบุช่วงเวลาที่สะดวก ไม่เกิน 80 ตัวอักษร');
  }
  if (noteTrim.length > 200) throw new HttpsError('invalid-argument', 'หมายเหตุยาวเกิน 200 ตัวอักษร');
  if (!inspectText(`${windowTrim}\n${noteTrim}`).allowed) {
    throw new HttpsError('failed-precondition', 'ห้ามใส่เบอร์โทรหรือช่องทางติดต่อในข้อความ');
  }
  return { windowText: windowTrim, note: noteTrim };
}

export const previewOrderQuote = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const productId = readProductId(request.data);
  const db = getFirestore();
  const productSnap = await db.collection(collectionNames.products).doc(productId).get();
  if (!productSnap.exists) throw new HttpsError('not-found', 'ไม่พบสินค้า');
  const product = readCatalogItem(productSnap.data());
  if (!product) throw new HttpsError('failed-precondition', 'ข้อมูลสินค้าไม่ครบ');
  if (product.sellerId === uid) throw new HttpsError('failed-precondition', 'ซื้อสินค้าของตัวเองไม่ได้');

  const nowMs = Date.now();
  const lock = classifyProductLock({ status: product.status, reservedUntil: product.reservedUntil, nowMs });
  if (lock === 'HELD') {
    if (!product.reservedOrderId) throw new HttpsError('failed-precondition', 'สินค้าถูกจองอยู่ ลองใหม่หลังหมดเวลาล็อก');
    const orderSnap = await db.collection(collectionNames.orders).doc(product.reservedOrderId).get();
    const order = orderSnap.data();
    const stillHeld = orderSnap.exists
      && order?.buyerId === uid
      && order.status === 'RESERVED'
      && !shouldReleaseReservedOrder(order.status, order.reservedUntil, nowMs);
    if (stillHeld && order) {
      const stored = quoteFromStoredOrder(productId, orderSnap.id, order);
      if (!stored) throw new HttpsError('failed-precondition', 'อ่านยอดที่ล็อกไว้ไม่สำเร็จ');
      return stored;
    }
    if (orderSnap.exists && order?.status === 'RESERVED' && !shouldReleaseReservedOrder(order.status, order.reservedUntil, nowMs)) {
      throw new HttpsError('failed-precondition', 'สินค้าถูกจองอยู่ ลองใหม่หลังหมดเวลาล็อก');
    }
  }
  if (lock === 'UNAVAILABLE') throw new HttpsError('failed-precondition', 'สินค้านี้ยังไม่เปิดขาย');

  const rules = await loadRules(db);
  const branches = readBranches((await db.collection(collectionNames.branches).get()).docs);
  const buyerPin = requirePin((await db.doc(privateProfilePath(uid)).get()).data(), 'buyer');
  const sellerPin = requirePin((await db.doc(privateProfilePath(product.sellerId)).get()).data(), 'seller');
  requireSameBranch({ productBranchId: product.branchId, buyer: buyerPin, seller: sellerPin, branches });
  const { distance, quote } = await drivingQuote({
    origin: sellerPin,
    destination: buyerPin,
    itemPrice: product.price,
    size: product.size,
    rules,
  });
  return presentBuyerQuote({
    productId,
    productTitle: product.title,
    size: product.size,
    itemPrice: quote.itemPrice,
    distanceKm: distance.distanceKm,
    isEstimatedDistance: distance.isEstimatedDistance,
    deliveryFee: quote.deliveryFee,
    totalBuyerPay: quote.totalBuyerPay,
  });
});

export const createOrderAndReserve = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const productId = readProductId(request.data);
  const db = getFirestore();
  const productRef = db.collection(collectionNames.products).doc(productId);
  const previewSnap = await productRef.get();
  if (!previewSnap.exists) throw new HttpsError('not-found', 'ไม่พบสินค้า');
  const previewItem = readCatalogItem(previewSnap.data());
  if (!previewItem) throw new HttpsError('failed-precondition', 'ข้อมูลสินค้าไม่ครบ');
  if (previewItem.sellerId === uid) throw new HttpsError('failed-precondition', 'ซื้อสินค้าของตัวเองไม่ได้');

  const previewLock = classifyProductLock({
    status: previewItem.status,
    reservedUntil: previewItem.reservedUntil,
    nowMs: Date.now(),
  });
  if (previewLock === 'HELD' && previewItem.reservedOrderId) {
    const heldSnap = await db.collection(collectionNames.orders).doc(previewItem.reservedOrderId).get();
    const held = heldSnap.data();
    if (heldSnap.exists && held?.buyerId === uid && held.status === 'RESERVED') {
      return sessionOrThrow(heldSnap.id, held);
    }
    if (heldSnap.exists && held?.status === 'RESERVED' && !shouldReleaseReservedOrder(held.status, held.reservedUntil, Date.now())) {
      throw new HttpsError('failed-precondition', 'สินค้าถูกจองอยู่ ลองใหม่หลังหมดเวลาล็อก');
    }
  }
  if (previewLock === 'UNAVAILABLE') throw new HttpsError('failed-precondition', 'สินค้านี้ยังไม่เปิดขาย');

  const rules = await loadRules(db);
  const branches = readBranches((await db.collection(collectionNames.branches).get()).docs);
  const buyerRef = db.doc(privateProfilePath(uid));
  const sellerRef = db.doc(privateProfilePath(previewItem.sellerId));
  const buyerPin = requirePin((await buyerRef.get()).data(), 'buyer');
  const sellerPin = requirePin((await sellerRef.get()).data(), 'seller');
  const branchId = requireSameBranch({
    productBranchId: previewItem.branchId,
    buyer: buyerPin,
    seller: sellerPin,
    branches,
  });
  const priced = await drivingQuote({
    origin: sellerPin,
    destination: buyerPin,
    itemPrice: previewItem.price,
    size: previewItem.size,
    rules,
  });

  const draftRef = db.collection(collectionNames.orders).doc();
  const outcome = await db.runTransaction(async (tx) => {
    const productSnap = await tx.get(productRef);
    const buyerSnap = await tx.get(buyerRef);
    const sellerSnap = await tx.get(sellerRef);
    const rulesSnap = await tx.get(db.doc(businessRulesPath()));
    const branchSnap = await tx.get(db.collection(collectionNames.branches));
    const product = readCatalogItem(productSnap.data());
    if (!productSnap.exists || !product) throw new HttpsError('not-found', 'ไม่พบสินค้า');
    if (product.sellerId !== previewItem.sellerId) {
      throw new HttpsError('failed-precondition', 'ข้อมูลสินค้าเปลี่ยน ลองสั่งซื้ออีกครั้ง');
    }
    if (product.sellerId === uid) throw new HttpsError('failed-precondition', 'ซื้อสินค้าของตัวเองไม่ได้');

    const nowMs = Date.now();
    const existingRef = product.reservedOrderId
      ? db.collection(collectionNames.orders).doc(product.reservedOrderId)
      : null;
    const existingSnap = existingRef ? await tx.get(existingRef) : null;
    const lock = classifyProductLock({ status: product.status, reservedUntil: product.reservedUntil, nowMs });
    if (lock === 'HELD') {
      const existing = existingSnap?.data();
      if (existingSnap?.exists && existing?.buyerId === uid && existing.status === 'RESERVED') {
        return { id: existingSnap.id, data: existing };
      }
      throw new HttpsError('failed-precondition', 'สินค้าถูกจองอยู่ ลองใหม่หลังหมดเวลาล็อก');
    }
    if (lock === 'UNAVAILABLE') throw new HttpsError('failed-precondition', 'สินค้านี้ยังไม่เปิดขาย');

    const committedRules = parseBusinessRules(rulesSnap.exists ? rulesSnap.data() : undefined);
    const buyerNow = requirePin(buyerSnap.data(), 'buyer');
    const sellerNow = requirePin(sellerSnap.data(), 'seller');
    if (!samePoint(buyerNow, buyerPin) || !samePoint(sellerNow, sellerPin)) {
      throw new HttpsError('failed-precondition', 'พิกัดเปลี่ยนระหว่างคำนวณค่าส่ง ลองสั่งซื้ออีกครั้ง');
    }

    let quote: PriceQuote;
    try {
      quote = quoteOrder(product.price, priced.distance.distanceKm, product.size, committedRules);
    } catch {
      throw new HttpsError('failed-precondition', 'คำนวณราคาไม่สำเร็จ');
    }
    if (quote.sellerNet < 0) throw new HttpsError('failed-precondition', 'ราคาสินค้าต่ำกว่าค่าคอมขั้นต่ำ');
    const committedBranchId = requireSameBranch({
      productBranchId: product.branchId,
      buyer: buyerNow,
      seller: sellerNow,
      branches: readBranches(branchSnap.docs),
    });
    if (committedBranchId !== branchId) {
      throw new HttpsError('failed-precondition', 'สาขาเปลี่ยนระหว่างคำนวณค่าส่ง ลองสั่งซื้ออีกครั้ง');
    }

    const nowIso = new Date(nowMs).toISOString();
    const reservedUntil = reservationDeadlineIso(nowMs);
    if (lock === 'EXPIRED_HOLD' && existingSnap?.exists) {
      if (!shouldReleaseReservedOrder(existingSnap.get('status'), existingSnap.get('reservedUntil'), nowMs)) {
        throw new HttpsError('failed-precondition', 'สินค้าถูกจองอยู่ ลองใหม่หลังหมดเวลาล็อก');
      }
      tx.update(existingSnap.ref, expiredOrderPatch(nowIso));
    }

    const body = {
      branchId,
      productId,
      productTitle: product.title,
      productPhotoUrl: product.photoUrl,
      buyerId: uid,
      sellerId: product.sellerId,
      size: product.size,
      itemPrice: quote.itemPrice,
      commission: quote.commission,
      deliveryFee: quote.deliveryFee,
      totalBuyerPay: quote.totalBuyerPay,
      sellerNet: quote.sellerNet,
      routeDistanceKm: priced.distance.distanceKm,
      isEstimatedDistance: priced.distance.isEstimatedDistance,
      reservedUntil,
      qrPayload: buildPaymentQr(committedRules.kshop.rawQrPayload, quote.totalBuyerPay),
      slipMockEnabled: mockSlipsEnabled(),
      slipStoragePath: null,
      pickupReady: null,
      status: 'RESERVED' as const,
      payment: emptyPayment(),
      deliveryTripId: null,
      driverId: null,
      productPhotoUrls: [] as string[],
      deliveryOtpHash: null,
      deliveryOtpAttempts: 0,
      deliveredAt: null,
      claimDeadlineAt: null,
      payoutEligibleAt: null,
      claim: emptyOrderClaim(),
      payoutBatchId: null,
      payoutSlipUrl: null,
      settledAt: null,
      buyerRefundSlipUrl: null,
      refundedAt: null,
      imagesPurgedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    tx.set(draftRef, body);
    tx.update(productRef, reservedProductPatch(draftRef.id, reservedUntil, nowIso));
    return { id: draftRef.id, data: body };
  });

  return sessionOrThrow(outcome.id, outcome.data);
});

export const cancelReservedOrder = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const db = getFirestore();
  const orderRef = db.collection(collectionNames.orders).doc(orderId);
  await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = orderSnap.data() ?? {};
    if (data.buyerId !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ซื้อที่ยกเลิกการจองได้');
    if (data.status === 'CANCELLED') return;
    if (data.status !== 'RESERVED') throw new HttpsError('failed-precondition', 'ยกเลิกได้เฉพาะออเดอร์ที่รอชำระเงิน');
    const productId = typeof data.productId === 'string' ? data.productId : '';
    const productRef = productId ? db.collection(collectionNames.products).doc(productId) : null;
    const productSnap = productRef ? await tx.get(productRef) : null;
    const nowIso = new Date().toISOString();
    tx.update(orderRef, cancelledOrderPatch(nowIso));
    if (
      productRef
      && productSnap?.exists
      && productSnap.get('status') === 'RESERVED'
      && productSnap.get('reservedOrderId') === orderId
    ) {
      tx.update(productRef, unlockedProductPatch(nowIso));
    }
  });
  return { orderId, status: 'CANCELLED' as const };
});

export const markOrderReadyForPickup = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const pickup = readPickup(request.data);
  const db = getFirestore();
  const readyAt = new Date().toISOString();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const snap = await tx.get(orderRef);
    if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = snap.data() ?? {};
    if (data.sellerId !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ขายของออเดอร์นี้');
    if (data.status !== 'PAID') throw new HttpsError('failed-precondition', 'ยืนยันรับของได้หลังลูกค้าชำระเงินแล้ว');
    tx.update(orderRef, {
      pickupReady: { windowText: pickup.windowText, note: pickup.note, readyAt },
      updatedAt: readyAt,
    });
  });
  return {
    orderId,
    status: 'PAID' as const,
    pickupReady: { windowText: pickup.windowText, note: pickup.note, readyAt },
  };
});

export const releaseExpiredOrders = onSchedule({
  schedule: 'every 5 minutes',
  region: 'asia-southeast1',
  timeZone: 'Asia/Bangkok',
}, async () => {
  const released = await releaseExpiredReservations(getFirestore(), Date.now());
  console.log('releaseExpiredOrders', { released });
});
