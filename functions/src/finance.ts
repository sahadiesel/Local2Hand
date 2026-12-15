import { type DocumentData, type DocumentSnapshot, type Firestore, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  bangkokDateKey,
  buildPromptPayQr,
  buyerRefundDue,
  collectionNames,
  inspectText,
  headquartersFinanceDenial,
  kshopDayPayIn,
  payoutAmount,
  payoutReceiptDrafts,
  privateProfilePath,
  readOrderClaim,
  readPrivateProfile,
  receiptDocId,
  returnDeliveryReceiptDraft,
  roundThb,
  storagePathFromDownloadUrl,
  type PayoutOrderFacts,
  type ReceiptDraft,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';
import { readOrderId } from './slipImage';
import { openReceiptBook } from './services/receiptBook';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 120 };
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BATCH_LIMIT = 20;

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

function storedBranchId(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function requireFinanceAdmin(uid: string, token: object | undefined): Promise<void> {
  const isHqAdmin = await callerIsPurgeAdmin(uid, token);
  const snap = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const roles = snap.get('roles');
  const denial = headquartersFinanceDenial({
    isHqAdmin,
    isBranchAdmin: Array.isArray(roles) && roles.includes('branch_admin'),
  });
  if (denial) throw new HttpsError('permission-denied', denial);
}

function factsFrom(id: string, data: DocumentData): PayoutOrderFacts {
  const claim = readOrderClaim(data.claim);
  return {
    orderId: id,
    buyerId: text(data.buyerId),
    sellerId: text(data.sellerId),
    branchId: storedBranchId(data.branchId),
    status: text(data.status),
    claimStatus: claim.status,
    itemPrice: money(data.itemPrice),
    commission: money(data.commission),
    deliveryFee: money(data.deliveryFee),
    totalBuyerPay: money(data.totalBuyerPay),
    sellerNet: money(data.sellerNet),
    adjustedCommissionFee: claim.adjustedCommissionFee,
    adjustedSellerNetPayout: claim.adjustedSellerNetPayout,
    buyerRefundAmount: claim.buyerRefundAmount,
    returnDeliveryFee: claim.returnDeliveryFee,
    returnFeeStatus: claim.returnFeeStatus,
    payoutEligibleAt: typeof data.payoutEligibleAt === 'string' ? data.payoutEligibleAt : null,
    payoutBatchId: typeof data.payoutBatchId === 'string' ? data.payoutBatchId : null,
    settledAt: typeof data.settledAt === 'string' ? data.settledAt : null,
    refundedAt: typeof data.refundedAt === 'string' ? data.refundedAt : null,
  };
}

function slipUrl(value: unknown, prefix: string): string {
  if (typeof value !== 'string' || !value.startsWith('https://')) {
    throw new HttpsError('invalid-argument', 'แนบรูปสลิป');
  }
  const path = storagePathFromDownloadUrl(value);
  if (!path || !path.startsWith(prefix)) throw new HttpsError('invalid-argument', 'สลิปต้องอยู่ในโฟลเดอร์ที่กำหนด');
  return value;
}

function ledgerRef(db: Firestore, orderId: string, suffix: string) {
  return db.collection(collectionNames.ledgerEntries).doc(`${orderId}__${suffix}`);
}

export const createDailyPayoutBatch = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const db = getFirestore();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const snap = await db.collection(collectionNames.orders).where('status', '==', 'DELIVERED').get();
  const grouped = new Map<string, { sellerId: string; branchId: string | null; orderIds: string[] }>();
  for (const doc of snap.docs) {
    const facts = factsFrom(doc.id, doc.data());
    if (payoutAmount(facts, nowMs) === null) continue;
    const branchId = facts.branchId ?? null;
    const key = `${facts.sellerId}\u0000${branchId ?? ''}`;
    const group = grouped.get(key) ?? { sellerId: facts.sellerId, branchId, orderIds: [] };
    if (group.orderIds.length >= BATCH_LIMIT) continue;
    group.orderIds.push(doc.id);
    grouped.set(key, group);
  }
  const batches: { batchId: string; sellerId: string; branchId: string | null; netAmount: number; orderCount: number; qrReady: boolean }[] = [];
  for (const group of grouped.values()) {
    const { sellerId, branchId, orderIds } = group;
    const created = await db.runTransaction(async (tx) => {
      const profile = await tx.get(db.doc(privateProfilePath(sellerId)));
      const orders: DocumentSnapshot[] = [];
      for (const orderId of orderIds) {
        orders.push(await tx.get(db.collection(collectionNames.orders).doc(orderId)));
      }
      const lines: { id: string; amount: number }[] = [];
      for (const order of orders) {
        if (!order.exists) continue;
        const facts = factsFrom(order.id, order.data() ?? {});
        const amount = payoutAmount(facts, nowMs);
        if (amount === null || facts.sellerId !== sellerId) continue;
        if ((facts.branchId ?? null) !== branchId) continue;
        lines.push({ id: order.id, amount });
      }
      if (lines.length === 0) return null;
      const netAmount = roundThb(lines.reduce((sum, line) => sum + line.amount, 0));
      const promptPayId = readPrivateProfile(profile.data()).bankAccount?.promptPayId ?? '';
      let qrPayload: string | null = null;
      if (promptPayId) {
        try {
          qrPayload = buildPromptPayQr(promptPayId, netAmount);
        } catch {
          qrPayload = null;
        }
      }
      const batchRef = db.collection(collectionNames.payoutBatches).doc();
      const serviceDate = bangkokDateKey(nowIso) ?? nowIso.slice(0, 10);
      tx.set(batchRef, {
        serviceDate,
        sellerId,
        branchId,
        orderIds: lines.map((line) => line.id),
        netAmount,
        qrPayload,
        status: 'PENDING',
        slipUrl: null,
        paidAt: null,
        adminId: uid,
        createdAt: nowIso,
      });
      for (const line of lines) {
        tx.update(db.collection(collectionNames.orders).doc(line.id), {
          payoutBatchId: batchRef.id,
          updatedAt: nowIso,
        });
      }
      return { batchId: batchRef.id, sellerId, branchId, netAmount, orderCount: lines.length, qrReady: qrPayload !== null };
    });
    if (created) batches.push(created);
  }
  return { batches };
});

export const confirmSellerPayout = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const raw = request.data && typeof request.data === 'object' ? request.data as { batchId?: unknown; payoutSlipUrl?: unknown } : {};
  if (typeof raw.batchId !== 'string' || !ID.test(raw.batchId)) throw new HttpsError('invalid-argument', 'รหัสชุดโอนไม่ถูกต้อง');
  const payoutSlipUrl = slipUrl(raw.payoutSlipUrl, `payout_slips/${raw.batchId}/`);
  const db = getFirestore();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await db.runTransaction(async (tx) => {
    const batchRef = db.collection(collectionNames.payoutBatches).doc(raw.batchId as string);
    const batch = await tx.get(batchRef);
    if (!batch.exists) throw new HttpsError('not-found', 'ไม่พบชุดโอน');
    if (batch.get('status') !== 'PENDING') throw new HttpsError('failed-precondition', 'ชุดนี้โอนแล้ว');
    const orderIds = batch.get('orderIds');
    if (!Array.isArray(orderIds) || orderIds.some((id) => typeof id !== 'string')) {
      throw new HttpsError('failed-precondition', 'ชุดโอนไม่มีออเดอร์');
    }
    const receiptIds = orderIds.flatMap((id) => [
      receiptDocId(id, 'SELLER_COMMISSION'),
      receiptDocId(id, 'BUYER_DELIVERY'),
      receiptDocId(id, 'ORDER_SUMMARY'),
    ]);
    const orders: DocumentSnapshot[] = [];
    const sellerLedgers: DocumentSnapshot[] = [];
    for (const orderId of orderIds) {
      orders.push(await tx.get(db.collection(collectionNames.orders).doc(orderId)));
      sellerLedgers.push(await tx.get(ledgerRef(db, orderId, 'seller_payable')));
    }
    const book = await openReceiptBook(tx, db, nowMs, receiptIds);
    const sellerId = text(batch.get('sellerId'));
    let net = 0;
    const drafts: { orderId: string; amount: number; rows: ReceiptDraft[] }[] = [];
    for (const order of orders) {
      if (!order.exists) throw new HttpsError('failed-precondition', 'ออเดอร์ในชุดหายไป');
      const facts = factsFrom(order.id, order.data() ?? {});
      if (facts.payoutBatchId !== batch.id || facts.sellerId !== sellerId || facts.status !== 'DELIVERED') {
        throw new HttpsError('failed-precondition', 'ออเดอร์ในชุดไม่พร้อมโอน');
      }
      const amount = payoutAmount({ ...facts, payoutBatchId: null }, nowMs);
      if (amount === null) throw new HttpsError('failed-precondition', 'ออเดอร์ยังไม่พ้นระยะพักเงิน');
      net = roundThb(net + amount);
      drafts.push({ orderId: order.id, amount, rows: payoutReceiptDrafts(facts, book.issuer) });
    }
    if (roundThb(money(batch.get('netAmount'))) !== net) {
      throw new HttpsError('failed-precondition', 'ยอดชุดโอนไม่ตรงกับออเดอร์');
    }
    tx.update(batchRef, { status: 'PAID', slipUrl: payoutSlipUrl, paidAt: nowIso, adminId: uid });
    drafts.forEach((row, index) => {
      const order = orders[index];
      const sellerLedger = sellerLedgers[index];
      if (!order || !sellerLedger) return;
      const data = order.data() ?? {};
      tx.update(order.ref, {
        status: 'SETTLED',
        payoutSlipUrl,
        settledAt: nowIso,
        updatedAt: nowIso,
      });
      const party = { buyerId: text(data.buyerId), sellerId: text(data.sellerId) };
      const createdAt = typeof sellerLedger.get('createdAt') === 'string' ? sellerLedger.get('createdAt') : nowIso;
      const branchId = storedBranchId(data.branchId);
      tx.set(sellerLedger.ref, {
        orderId: row.orderId,
        branchId,
        ...party,
        type: 'SELLER_PAYABLE',
        amount: 0,
        currency: 'THB',
        status: 'SETTLED',
        transRef: text(sellerLedger.get('transRef')) || `payout:${batch.id}`,
        createdAt,
        updatedAt: nowIso,
      }, { merge: true });
      tx.set(ledgerRef(db, row.orderId, 'pay_out'), {
        orderId: row.orderId,
        branchId,
        ...party,
        type: 'PAY_OUT',
        amount: row.amount,
        currency: 'THB',
        status: 'SETTLED',
        transRef: `payout:${batch.id}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      for (const draft of row.rows) book.issue(draft, batch.id, nowIso);
    });
    book.saveSequence(nowIso);
  });
  return { batchId: raw.batchId, status: 'PAID' };
});

export const confirmBuyerRefund = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const orderId = readOrderId(request.data);
  const buyerRefundSlipUrl = slipUrl(
    request.data && typeof request.data === 'object' ? (request.data as { buyerRefundSlipUrl?: unknown }).buyerRefundSlipUrl : null,
    `refund_slips/${orderId}/`,
  );
  const db = getFirestore();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const order = await tx.get(orderRef);
    const refundLedger = await tx.get(ledgerRef(db, orderId, 'buyer_refund'));
    const sellerLedger = await tx.get(ledgerRef(db, orderId, 'seller_payable'));
    const book = await openReceiptBook(tx, db, nowMs, [receiptDocId(orderId, 'SELLER_RETURN_DELIVERY')]);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const facts = factsFrom(orderId, order.data() ?? {});
    const due = buyerRefundDue(facts);
    if (due === null) throw new HttpsError('failed-precondition', 'ออเดอร์นี้ไม่มีเงินที่ต้องคืนผู้ซื้อ');
    const data = order.data() ?? {};
    const party = { buyerId: text(data.buyerId), sellerId: text(data.sellerId) };
    const branchId = facts.branchId ?? null;
    tx.update(orderRef, { buyerRefundSlipUrl, refundedAt: nowIso, updatedAt: nowIso });
    if (refundLedger.exists) {
      tx.set(refundLedger.ref, { amount: 0, status: 'SETTLED', branchId, updatedAt: nowIso }, { merge: true });
    }
    if (facts.status === 'PICKUP_REJECTED' || facts.status === 'CANCELLED_BY_BUYER' || facts.claimStatus === 'RESOLVED_RETURN') {
      tx.set(sellerLedger.ref, {
        orderId,
        branchId,
        ...party,
        type: 'SELLER_PAYABLE',
        amount: 0,
        currency: 'THB',
        status: 'SETTLED',
        transRef: text(sellerLedger.get('transRef')) || `refund:${orderId}`,
        createdAt: typeof sellerLedger.get('createdAt') === 'string' ? sellerLedger.get('createdAt') : nowIso,
        updatedAt: nowIso,
      }, { merge: true });
    }
    tx.set(ledgerRef(db, orderId, 'refund'), {
      orderId,
      branchId,
      ...party,
      type: 'REFUND',
      amount: due,
      currency: 'THB',
      status: 'SETTLED',
      transRef: `refund:${orderId}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const returnReceipt = returnDeliveryReceiptDraft(facts, book.issuer);
    if (returnReceipt) book.issue(returnReceipt, null, nowIso);
    book.saveSequence(nowIso);
  });
  return { orderId, refundedAt: nowIso };
});

export const reconcileKShopDay = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const raw = request.data && typeof request.data === 'object' ? request.data as Record<string, unknown> : {};
  if (typeof raw.date !== 'string' || !DAY.test(raw.date)) throw new HttpsError('invalid-argument', 'ระบุวันที่เป็น YYYY-MM-DD');
  if (typeof raw.kshopReported !== 'number' || !Number.isFinite(raw.kshopReported) || raw.kshopReported < 0) {
    throw new HttpsError('invalid-argument', 'ระบุยอดปิดวันจาก K SHOP');
  }
  const note = typeof raw.note === 'string' ? raw.note.trim() : '';
  if (note.length > 300) throw new HttpsError('invalid-argument', 'บันทึกยาวเกิน 300 ตัวอักษร');
  if (note && !inspectText(note).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในบันทึก');
  const db = getFirestore();
  const snap = await db.collection(collectionNames.orders).get();
  const payIn = kshopDayPayIn(snap.docs.map((doc) => {
    const payment = doc.get('payment');
    const verifiedAt = payment && typeof payment === 'object' ? (payment as { verifiedAt?: unknown }).verifiedAt : null;
    return {
      orderId: doc.id,
      status: text(doc.get('status')),
      totalBuyerPay: money(doc.get('totalBuyerPay')),
      verifiedAt: typeof verifiedAt === 'string' ? verifiedAt : null,
    };
  }), raw.date);
  const nowIso = new Date().toISOString();
  const difference = roundThb(raw.kshopReported - payIn.systemPayIn);
  const ref = db.collection(collectionNames.kshopReconciliations).doc(raw.date);
  const existing = await ref.get();
  await ref.set({
    date: raw.date,
    systemPayIn: payIn.systemPayIn,
    kshopReported: roundThb(raw.kshopReported),
    difference,
    orderIds: payIn.orderIds,
    note: note || null,
    adminId: uid,
    createdAt: existing.exists && typeof existing.get('createdAt') === 'string' ? existing.get('createdAt') : nowIso,
    updatedAt: nowIso,
  });
  return { date: raw.date, systemPayIn: payIn.systemPayIn, difference };
});

export const advancePayoutEligibilityForTest = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const raw = request.data && typeof request.data === 'object' ? request.data as { testMode?: unknown; orderIds?: unknown } : {};
  if (raw.testMode !== true) throw new HttpsError('failed-precondition', 'ใช้ได้เฉพาะโหมดทดสอบ');
  if (!Array.isArray(raw.orderIds) || raw.orderIds.length === 0 || raw.orderIds.length > BATCH_LIMIT) {
    throw new HttpsError('invalid-argument', 'ระบุออเดอร์ที่จะเร่งเวลา');
  }
  if (raw.orderIds.some((id) => typeof id !== 'string' || !ID.test(id))) {
    throw new HttpsError('invalid-argument', 'รหัสออเดอร์ไม่ถูกต้อง');
  }
  const db = getFirestore();
  const payoutEligibleAt = new Date(Date.now() - 1000).toISOString();
  const updated = await db.runTransaction(async (tx) => {
    const orders: DocumentSnapshot[] = [];
    for (const orderId of raw.orderIds as string[]) {
      orders.push(await tx.get(db.collection(collectionNames.orders).doc(orderId)));
    }
    const nowIso = new Date().toISOString();
    const ids: string[] = [];
    for (const order of orders) {
      if (!order.exists) continue;
      const facts = factsFrom(order.id, order.data() ?? {});
      if (facts.status !== 'DELIVERED' || facts.claimStatus === 'OPEN' || facts.payoutBatchId || facts.settledAt) continue;
      tx.update(order.ref, { payoutEligibleAt, updatedAt: nowIso });
      ids.push(order.id);
    }
    return ids;
  });
  return { payoutEligibleAt, orderIds: updated };
});
