import { type DocumentData, type DocumentReference, type Firestore, type Transaction, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  businessRulesPath,
  claimEvidenceUrlsAccepted,
  claimWindowIsOpen,
  canModerateBranch,
  collectionNames,
  headquartersFinanceDenial,
  discountLedgerPlan,
  inspectText,
  parseBusinessRules,
  readOrderClaim,
  readSellerStats,
  receiptDocId,
  recordClaim,
  returnDeliveryReceiptDraft,
  returnLedgerPlan,
  roundThb,
  settleDiscountClaim,
  settleReturnClaim,
  type ItemSize,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';
import { readOrderId } from './slipImage';
import { buildPaymentQr } from './services/checkoutView';
import { openReceiptBook } from './services/receiptBook';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function amount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readSize(value: unknown): ItemSize {
  return value === 'M' || value === 'L' ? value : 'S';
}

function cleanText(value: unknown, label: string, required: boolean): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpsError('invalid-argument', label);
    return null;
  }
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'ข้อความไม่ถูกต้อง');
  const note = value.trim();
  if (required && (note.length < 5 || note.length > 300)) {
    throw new HttpsError('invalid-argument', 'ข้อความต้องมี 5 ถึง 300 ตัวอักษร');
  }
  if (!required && note.length > 300) throw new HttpsError('invalid-argument', 'ข้อความยาวเกิน 300 ตัวอักษร');
  if (!note) return null;
  if (!inspectText(note).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในข้อความ');
  return note;
}

function readEvidence(data: unknown, orderId: string): string[] {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const urls = (data as { evidenceImageUrls?: unknown }).evidenceImageUrls;
  if (!Array.isArray(urls) || urls.some((url) => typeof url !== 'string')) {
    throw new HttpsError('invalid-argument', 'ระบุรูปหลักฐานเคลม');
  }
  if (!claimEvidenceUrlsAccepted(urls, orderId)) {
    throw new HttpsError('invalid-argument', 'ต้องมีรูปหลักฐาน 1–3 รูปในโฟลเดอร์ของออเดอร์นี้');
  }
  return urls;
}

function ledgerRef(db: Firestore, orderId: string, suffix: string) {
  return db.collection(collectionNames.ledgerEntries).doc(`${orderId}__${suffix}`);
}

function partyOf(data: DocumentData) {
  return { buyerId: text(data.buyerId), sellerId: text(data.sellerId) };
}

function writeLedger(input: {
  tx: Transaction;
  ref: DocumentReference;
  existingCreatedAt: unknown;
  orderId: string;
  buyerId: string;
  sellerId: string;
  type: string;
  branchId: string | null;
  amount: number;
  transRef: string;
  nowIso: string;
  breakdown?: { commission: number; deliveryFee: number };
  status?: 'PENDING' | 'SETTLED';
  settledVia?: 'PAID' | 'DEDUCTED';
}): void {
  const createdAt = typeof input.existingCreatedAt === 'string' ? input.existingCreatedAt : input.nowIso;
  const body: Record<string, unknown> = {
    orderId: input.orderId,
    branchId: input.branchId,
    buyerId: input.buyerId,
    sellerId: input.sellerId,
    type: input.type,
    amount: roundThb(input.amount),
    currency: 'THB',
    status: input.status ?? 'PENDING',
    transRef: input.transRef || `claim:${input.orderId}`,
    createdAt,
    updatedAt: input.nowIso,
  };
  if (input.breakdown) body.breakdown = input.breakdown;
  if (input.settledVia) body.settledVia = input.settledVia;
  input.tx.set(input.ref, body);
}

export const openOrderClaim = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const evidenceImageUrls = readEvidence(request.data, orderId);
  const reason = cleanText(
    request.data && typeof request.data === 'object' ? (request.data as { reason?: unknown }).reason : null,
    'ระบุเหตุผลในการเคลม',
    true,
  );
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const order = await tx.get(orderRef);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = order.data() ?? {};
    if (data.buyerId !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ซื้อของออเดอร์นี้');
    if (data.status !== 'DELIVERED') throw new HttpsError('failed-precondition', 'แจ้งเคลมได้หลังรับสินค้าแล้ว');
    const claim = readOrderClaim(data.claim);
    if (claim.status !== 'NONE') throw new HttpsError('failed-precondition', 'ออเดอร์นี้มีการเคลมแล้ว');
    const deadline = typeof data.claimDeadlineAt === 'string' ? data.claimDeadlineAt : null;
    if (!claimWindowIsOpen(deadline, Date.now())) {
      throw new HttpsError('failed-precondition', 'หมดเวลาแจ้งเคลมแล้ว');
    }
    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      status: 'DISPUTED',
      payoutEligibleAt: null,
      claim: {
        ...claim,
        status: 'OPEN',
        openedAt: nowIso,
        reason,
        evidenceImageUrls,
      },
      updatedAt: nowIso,
    });
  });
  return { orderId, status: 'DISPUTED' };
});

export const resolveOrderClaim = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const hq = await callerIsPurgeAdmin(uid, request.auth?.token);
  const orderId = readOrderId(request.data);
  const raw = request.data && typeof request.data === 'object' ? request.data as Record<string, unknown> : {};
  const outcome = raw.outcome;
  if (outcome !== 'RESOLVED_REJECTED' && outcome !== 'RESOLVED_DISCOUNT' && outcome !== 'RESOLVED_RETURN') {
    throw new HttpsError('invalid-argument', 'เลือกผลการตัดสิน');
  }
  const adminNote = cleanText(raw.adminNote, '', false);
  const refundOriginalDelivery = raw.refundOriginalDelivery === true;
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const rulesRef = db.doc(businessRulesPath());
    const sellerRef = ledgerRef(db, orderId, 'seller_payable');
    const companyRef = ledgerRef(db, orderId, 'company_revenue');
    const refundRef = ledgerRef(db, orderId, 'buyer_refund');
    const returnRef = ledgerRef(db, orderId, 'seller_return_fee');
    const order = await tx.get(orderRef);
    const callerSnap = await tx.get(db.collection(collectionNames.users).doc(uid));
    const rulesSnap = await tx.get(rulesRef);
    const sellerLedger = await tx.get(sellerRef);
    const companyLedger = await tx.get(companyRef);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = order.data() ?? {};
    const roles = callerSnap.get('roles');
    const roleList = Array.isArray(roles) ? roles : [];
    if (!canModerateBranch({
      isHqAdmin: hq,
      isBranchAdmin: roleList.includes('branch_admin'),
      assignedBranchId: typeof callerSnap.get('assignedBranchId') === 'string' ? callerSnap.get('assignedBranchId') as string : null,
      branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    })) {
      throw new HttpsError('permission-denied', 'ตัดสินเคลมได้เฉพาะออเดอร์ในสาขาของตัวเอง');
    }
    const sellerUser = await tx.get(db.collection(collectionNames.users).doc(text(data.sellerId)));
    const claim = readOrderClaim(data.claim);
    if (data.status !== 'DISPUTED' || claim.status !== 'OPEN') {
      throw new HttpsError('failed-precondition', 'ตัดสินได้เฉพาะเคลมที่ยังเปิดอยู่');
    }
    const rules = parseBusinessRules(rulesSnap.data());
    const nowIso = new Date().toISOString();
    const party = partyOf(data);
    const orderBranch = typeof data.branchId === 'string' && data.branchId ? data.branchId : null;
    const transRef = text((data.payment as { transRef?: unknown } | undefined)?.transRef);
    const baseClaim = {
      ...claim,
      status: outcome,
      resolvedAt: nowIso,
      adminNote,
    };
    const noteClaim = () => {
      if (!sellerUser.exists) return;
      tx.set(sellerUser.ref, {
        sellerStats: recordClaim(readSellerStats(sellerUser.get('sellerStats'))),
        updatedAt: nowIso,
      }, { merge: true });
    };

    if (outcome === 'RESOLVED_REJECTED') {
      tx.update(orderRef, {
        status: 'DELIVERED',
        payoutEligibleAt: nowIso,
        claim: baseClaim,
        updatedAt: nowIso,
      });
      noteClaim();
      return;
    }

    if (outcome === 'RESOLVED_DISCOUNT') {
      const agreed = raw.agreedDiscountAmount;
      if (typeof agreed !== 'number' || !Number.isFinite(agreed)) {
        throw new HttpsError('invalid-argument', 'ระบุยอดส่วนลด');
      }
      let settlement;
      try {
        settlement = settleDiscountClaim({
          itemPrice: amount(data.itemPrice),
          agreedDiscountAmount: agreed,
          rules,
        });
      } catch {
        throw new HttpsError('invalid-argument', 'ส่วนลดต้องมากกว่า 0 และไม่เกินราคาสินค้า');
      }
      const plan = discountLedgerPlan(settlement, amount(data.deliveryFee));
      tx.update(orderRef, {
        status: 'DELIVERED',
        payoutEligibleAt: nowIso,
        claim: {
          ...baseClaim,
          agreedDiscountAmount: settlement.buyerRefundAmount,
          adjustedItemPrice: settlement.adjustedItemPrice,
          adjustedCommissionFee: settlement.adjustedCommissionFee,
          adjustedSellerNetPayout: settlement.adjustedSellerNetPayout,
          buyerRefundAmount: settlement.buyerRefundAmount,
        },
        updatedAt: nowIso,
      });
      writeLedger({
        tx,
        ref: sellerRef,
        existingCreatedAt: sellerLedger.get('createdAt'),
        orderId,
        branchId: orderBranch,
        ...party,
        type: 'SELLER_PAYABLE',
        amount: plan.sellerPayable,
        transRef,
        nowIso,
      });
      writeLedger({
        tx,
        ref: companyRef,
        existingCreatedAt: companyLedger.get('createdAt'),
        orderId,
        branchId: orderBranch,
        ...party,
        type: 'COMPANY_REVENUE',
        amount: plan.companyRevenue,
        transRef,
        nowIso,
        breakdown: { commission: plan.companyCommission, deliveryFee: plan.companyDeliveryFee },
      });
      writeLedger({
        tx,
        ref: refundRef,
        existingCreatedAt: null,
        orderId,
        branchId: orderBranch,
        ...party,
        type: 'BUYER_REFUND_PAYABLE',
        amount: plan.buyerRefund,
        transRef,
        nowIso,
      });
      noteClaim();
      return;
    }

    const size = readSize(data.size);
    const settlement = settleReturnClaim({
      itemPrice: amount(data.itemPrice),
      originalDeliveryFee: amount(data.deliveryFee),
      routeDistanceKm: amount(data.routeDistanceKm),
      size,
      refundOriginalDelivery,
      rules,
    });
    const plan = returnLedgerPlan({
      buyerRefundAmount: settlement.buyerRefundAmount,
      returnDeliveryFee: settlement.returnDeliveryFee,
      originalDeliveryFee: amount(data.deliveryFee),
      refundOriginalDelivery,
    });
    const returnFeeStatus = plan.sellerReturnFee > 0 ? 'PENDING_SELLER_PAYMENT' : 'NONE';
    const returnFeeQrPayload = plan.sellerReturnFee > 0
      ? buildPaymentQr(rules.kshop.rawQrPayload, plan.sellerReturnFee)
      : null;
    tx.update(orderRef, {
      status: 'REFUNDED',
      payoutEligibleAt: null,
      claim: {
        ...baseClaim,
        buyerRefundAmount: plan.buyerRefund,
        returnDeliveryFee: plan.sellerReturnFee,
        returnFeeStatus,
        returnFeeQrPayload,
        adjustedItemPrice: 0,
        adjustedCommissionFee: 0,
        adjustedSellerNetPayout: 0,
      },
      updatedAt: nowIso,
    });
    writeLedger({
      tx,
      ref: sellerRef,
      existingCreatedAt: sellerLedger.get('createdAt'),
      orderId,
      branchId: orderBranch,
      ...party,
      type: 'SELLER_PAYABLE',
      amount: 0,
      transRef,
      nowIso,
    });
    writeLedger({
      tx,
      ref: companyRef,
      existingCreatedAt: companyLedger.get('createdAt'),
      orderId,
      branchId: orderBranch,
      ...party,
      type: 'COMPANY_REVENUE',
      amount: plan.companyRevenue,
      transRef,
      nowIso,
      breakdown: { commission: 0, deliveryFee: plan.companyDeliveryFee },
    });
    writeLedger({
      tx,
      ref: refundRef,
      existingCreatedAt: null,
      orderId,
      branchId: orderBranch,
      ...party,
      type: 'BUYER_REFUND_PAYABLE',
      amount: plan.buyerRefund,
      transRef,
      nowIso,
    });
    if (plan.sellerReturnFee > 0) {
      writeLedger({
        tx,
        ref: returnRef,
        existingCreatedAt: null,
        orderId,
        branchId: orderBranch,
        ...party,
        type: 'SELLER_RETURN_FEE_RECEIVABLE',
        amount: plan.sellerReturnFee,
        transRef,
        nowIso,
      });
    }
    noteClaim();
  });
  return { orderId, outcome };
});

export const markReturnFeeSettled = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const hq = await callerIsPurgeAdmin(uid, request.auth?.token);
  const caller = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const callerRoles = caller.get('roles');
  const denial = headquartersFinanceDenial({
    isHqAdmin: hq,
    isBranchAdmin: Array.isArray(callerRoles) && callerRoles.includes('branch_admin'),
  });
  if (denial) throw new HttpsError('permission-denied', denial);
  const orderId = readOrderId(request.data);
  const method = request.data && typeof request.data === 'object'
    ? (request.data as { method?: unknown }).method
    : null;
  if (method !== 'PAID' && method !== 'DEDUCTED') {
    throw new HttpsError('invalid-argument', 'ระบุว่าได้รับเงินแล้วหรือหักจากยอดผู้ขาย');
  }
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const orderRef = db.collection(collectionNames.orders).doc(orderId);
    const returnRef = ledgerRef(db, orderId, 'seller_return_fee');
    const order = await tx.get(orderRef);
    const ledger = await tx.get(returnRef);
    const book = await openReceiptBook(tx, db, Date.now(), [receiptDocId(orderId, 'SELLER_RETURN_DELIVERY')]);
    if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
    const data = order.data() ?? {};
    const orderBranch = typeof data.branchId === 'string' && data.branchId ? data.branchId : null;
    const claim = readOrderClaim(data.claim);
    if (claim.status !== 'RESOLVED_RETURN' || claim.returnFeeStatus !== 'PENDING_SELLER_PAYMENT') {
      throw new HttpsError('failed-precondition', 'ออเดอร์นี้ไม่มีค่าส่งคืนที่รอรับชำระ');
    }
    const nowIso = new Date().toISOString();
    tx.update(orderRef, {
      claim: { ...claim, returnFeeStatus: method },
      updatedAt: nowIso,
    });
    if (ledger.exists) {
      tx.update(returnRef, { status: 'SETTLED', settledVia: method, branchId: orderBranch, updatedAt: nowIso });
    }
    const returnReceipt = returnDeliveryReceiptDraft({
      orderId,
      buyerId: text(data.buyerId),
      sellerId: text(data.sellerId),
      status: text(data.status),
      claimStatus: 'RESOLVED_RETURN',
      itemPrice: amount(data.itemPrice),
      commission: amount(data.commission),
      deliveryFee: amount(data.deliveryFee),
      totalBuyerPay: amount(data.totalBuyerPay),
      sellerNet: amount(data.sellerNet),
      adjustedCommissionFee: claim.adjustedCommissionFee,
      adjustedSellerNetPayout: claim.adjustedSellerNetPayout,
      buyerRefundAmount: claim.buyerRefundAmount,
      returnDeliveryFee: claim.returnDeliveryFee,
      returnFeeStatus: method,
      branchId: orderBranch,
      payoutEligibleAt: null,
      payoutBatchId: null,
      settledAt: null,
      refundedAt: null,
    }, book.issuer);
    if (returnReceipt) book.issue(returnReceipt, null, nowIso);
    book.saveSequence(nowIso);
  });
  return { orderId, returnFeeStatus: method };
});
