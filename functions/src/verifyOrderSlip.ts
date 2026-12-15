import { getFirestore, type DocumentData } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  SLIP_REJECTION_MESSAGE,
  businessRulesPath,
  collectionNames,
  roundThb,
  toSatang,
  type OrderPaymentFacts,
  type SlipRejection,
} from '@local2hand/shared';
import './admin';
import { callerIsAdmin } from './auth';
import { readOrderId, readSlipImage, readSlipStoragePath } from './slipImage';
import { expiredOrderPatch, shouldReleaseReservedOrder, shouldUnlockProductForOrder, unlockedProductPatch } from './services/orderLock';
import { productReadyToSell, resolveKshopIdentity, settlementForVerifiedSlip } from './services/paymentSettlement';
import { releaseOneExpiredOrder } from './services/reservationMaintenance';
import { readSlipConfig, SlipApiError, verifySlipImage, type NormalizedSlip } from './services/slipVerifier';
import { toEpochMs } from './time';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };
const EXPIRED_MESSAGE = 'หมดเวลาจอง 15 นาทีแล้ว สินค้ากลับไปที่ฟีด';

function rejection(reason: SlipRejection): HttpsError {
  const code = reason === 'SLIP_REUSED' ? 'already-exists' : 'failed-precondition';
  return new HttpsError(code, SLIP_REJECTION_MESSAGE[reason], { reason });
}

function readMoney(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readOrderFacts(data: DocumentData): OrderPaymentFacts | null {
  const itemPrice = readMoney(data.itemPrice);
  const commission = readMoney(data.commission);
  const deliveryFee = readMoney(data.deliveryFee);
  const totalBuyerPay = readMoney(data.totalBuyerPay);
  const sellerNet = readMoney(data.sellerNet);
  if (
    itemPrice === null
    || commission === null
    || deliveryFee === null
    || totalBuyerPay === null
    || sellerNet === null
  ) {
    return null;
  }
  return {
    status: typeof data.status === 'string' ? data.status : '',
    itemPrice,
    commission,
    deliveryFee,
    totalBuyerPay,
    sellerNet,
    createdAtMs: toEpochMs(data.createdAt),
  };
}

function readParty(data: DocumentData): { buyerId: string; sellerId: string } | null {
  if (typeof data.buyerId !== 'string' || typeof data.sellerId !== 'string') return null;
  return { buyerId: data.buyerId, sellerId: data.sellerId };
}

function paidTransRef(data: DocumentData): string | null {
  const payment = data.payment;
  if (!payment || typeof payment !== 'object' || !('transRef' in payment)) return null;
  const transRef = (payment as { transRef?: unknown }).transRef;
  return typeof transRef === 'string' ? transRef : null;
}

function assertTransRef(transRef: string): void {
  const illegal = !transRef.trim() || transRef.length > 200 || /[/\s]/.test(transRef) || transRef === '.' || transRef === '..';
  if (illegal) throw new HttpsError('failed-precondition', 'รหัสอ้างอิงบนสลิปใช้ไม่ได้');
}

function assertCaller(party: { buyerId: string } | null, uid: string, isAdmin: boolean): void {
  if (!party) throw rejection('ORDER_TOTALS_INVALID');
  if (party.buyerId !== uid && !isAdmin) {
    throw new HttpsError('permission-denied', 'เฉพาะผู้ซื้อหรือแอดมินเท่านั้น');
  }
}

function paidResponse(input: {
  orderId: string;
  alreadyPaid: boolean;
  transRef: string;
  totalBuyerPay: number;
  sellerPayable: number;
  companyRevenue: number;
}) {
  return { status: 'PAID' as const, ...input };
}

export const verifyOrderSlip = onCall(callOptions, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  const uid = request.auth.uid;
  const orderId = readOrderId(request.data);
  const image = readSlipImage(request.data);
  const slipStoragePath = readSlipStoragePath(request.data, orderId);

  let config;
  try {
    config = readSlipConfig();
  } catch (error) {
    if (error instanceof SlipApiError) throw new HttpsError('failed-precondition', error.message);
    throw error;
  }

  const db = getFirestore();
  const orderRef = db.collection(collectionNames.orders).doc(orderId);
  const isAdmin = await callerIsAdmin(uid, request.auth.token);
  const preview = await orderRef.get();
  if (!preview.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
  let previewData = preview.data() ?? {};
  assertCaller(readParty(previewData), uid, isAdmin);

  const nowMs = Date.now();
  if (shouldReleaseReservedOrder(previewData.status, previewData.reservedUntil, nowMs)) {
    const released = await releaseOneExpiredOrder(db, orderId, nowMs);
    if (released) throw new HttpsError('failed-precondition', EXPIRED_MESSAGE);
    const fresh = await orderRef.get();
    previewData = fresh.data() ?? {};
  }
  if (previewData.status !== 'RESERVED' && previewData.status !== 'PAID') {
    throw rejection('ORDER_NOT_PAYABLE');
  }

  let normalized: NormalizedSlip;
  try {
    normalized = await verifySlipImage(image, config, {
      expectedAmountThb: readMoney(previewData.totalBuyerPay),
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (error instanceof SlipApiError) {
      console.error('slip provider could not read the image', { provider: config.provider });
      const message = config.provider === 'slipok' ? error.message : 'ตรวจสลิปไม่สำเร็จ';
      throw new HttpsError('failed-precondition', message);
    }
    console.error('verifyOrderSlip failed before the transaction');
    throw new HttpsError('internal', 'ตรวจสลิปไม่สำเร็จ');
  }
  assertTransRef(normalized.transRef);

  const outcome = await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    const usedRef = db.collection(collectionNames.usedSlips).doc(normalized.transRef);
    const usedSnap = await tx.get(usedRef);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = orderSnap.data() ?? {};
    const party = readParty(data);
    assertCaller(party, uid, isAdmin);
    const productId = typeof data.productId === 'string' ? data.productId : '';
    const productRef = productId ? db.collection(collectionNames.products).doc(productId) : null;
    const productSnap = productRef ? await tx.get(productRef) : null;
    const rulesSnap = await tx.get(db.doc(businessRulesPath()));

    if (data.status === 'PAID' && paidTransRef(data) === normalized.transRef) {
      return { kind: 'already' as const };
    }

    const decidedAt = Date.now();
    if (shouldReleaseReservedOrder(data.status, data.reservedUntil, decidedAt)) {
      const nowIso = new Date(decidedAt).toISOString();
      tx.update(orderRef, expiredOrderPatch(nowIso));
      if (productRef && shouldUnlockProductForOrder(productSnap?.data(), orderId)) {
        tx.update(productRef, unlockedProductPatch(nowIso));
      }
      return { kind: 'expired' as const };
    }

    const facts = readOrderFacts(data);
    if (!facts || !party) throw rejection('ORDER_TOTALS_INVALID');
    if (!productRef || !productReadyToSell(productSnap?.data(), orderId)) {
      throw new HttpsError('failed-precondition', 'สถานะสินค้าไม่ตรงกับออเดอร์');
    }

    const identity = resolveKshopIdentity(rulesSnap.data(), {
      merchantRef: config.merchantRef,
      accountName: config.accountName,
    });
    const decision = settlementForVerifiedSlip({
      orderId,
      branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
      party,
      facts,
      slip: {
        transRef: normalized.transRef,
        amountThb: normalized.amountThb,
        receiverRef: normalized.receiverRef,
        receiverName: normalized.receiverName,
        receiverAccount: normalized.receiverAccount,
        receiverProxy: normalized.receiverProxy,
        ref1: normalized.ref1,
        toMerchantId: normalized.toMerchantId,
        receiverBlob: normalized.receiverBlob,
        slipTimeMs: toEpochMs(normalized.slipTimeIso),
      },
      slipTimeIso: normalized.slipTimeIso,
      slipAlreadyUsed: usedSnap.exists && usedSnap.get('orderId') !== orderId,
      merchantRef: identity.merchantRef,
      accountName: identity.accountName,
      provider: config.provider,
      slipStoragePath,
      nowIso: new Date(decidedAt).toISOString(),
    });
    if (!decision.ok) throw rejection(decision.reason);

    tx.set(usedRef, decision.plan.usedSlip);
    tx.update(orderRef, decision.plan.orderUpdate);
    tx.update(productRef, decision.plan.productUpdate);
    tx.set(db.collection(collectionNames.ledgerEntries).doc(decision.plan.sellerLedgerId), decision.plan.sellerLedger);
    tx.set(db.collection(collectionNames.ledgerEntries).doc(decision.plan.companyLedgerId), decision.plan.companyLedger);
    return {
      kind: 'paid' as const,
      sellerPayable: decision.plan.sellerPayable,
      companyRevenue: decision.plan.companyRevenue,
      totalBuyerPay: decision.plan.totalBuyerPay,
    };
  });

  if (outcome.kind === 'expired') throw new HttpsError('failed-precondition', EXPIRED_MESSAGE);

  const fallbackRevenue = roundThb(
    (toSatang(readMoney(previewData.commission) ?? 0) + toSatang(readMoney(previewData.deliveryFee) ?? 0)) / 100,
  );
  return paidResponse({
    orderId,
    alreadyPaid: outcome.kind === 'already',
    transRef: normalized.transRef,
    totalBuyerPay: outcome.kind === 'paid' ? outcome.totalBuyerPay : roundThb(readMoney(previewData.totalBuyerPay) ?? 0),
    sellerPayable: outcome.kind === 'paid' ? outcome.sellerPayable : roundThb(readMoney(previewData.sellerNet) ?? 0),
    companyRevenue: outcome.kind === 'paid' ? outcome.companyRevenue : fallbackRevenue,
  });
});
