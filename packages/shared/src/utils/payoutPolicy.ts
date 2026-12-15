import type { BusinessRules } from '../config/businessRules';
import type { ClaimStatus, ReceiptIssuerSnapshot, ReceiptKind } from '../types/schema';
import { roundThb } from './pricing';

const BANGKOK_OFFSET_MS = 7 * 3_600_000;
const IN_TRANSIT = new Set(['PAID', 'ASSIGNED', 'ASSIGNED_TRIP', 'PICKED_UP']);

export interface ReceiptDraftLine {
  label: string;
  amount: number;
}

export interface ReceiptDraft {
  kind: ReceiptKind;
  orderId: string;
  /** Copied from the source order. */
  branchId: string | null;
  targetUid: string;
  lines: ReceiptDraftLine[];
  total: number;
  issuerSnapshot: ReceiptIssuerSnapshot;
}

export interface PayoutOrderFacts {
  orderId: string;
  buyerId: string;
  sellerId: string;
  /** Copied onto ledger lines, receipts, and the payout batch. */
  branchId?: string | null;
  status: string;
  claimStatus: ClaimStatus | string;
  itemPrice: number;
  commission: number;
  deliveryFee: number;
  totalBuyerPay: number;
  sellerNet: number;
  adjustedCommissionFee: number | null;
  adjustedSellerNetPayout: number | null;
  buyerRefundAmount: number | null;
  returnDeliveryFee: number | null;
  returnFeeStatus: string;
  payoutEligibleAt: string | null;
  payoutBatchId: string | null;
  settledAt: string | null;
  refundedAt: string | null;
}

export function bangkokYearMonth(nowMs: number): string {
  const shifted = new Date(nowMs + BANGKOK_OFFSET_MS);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  return `${shifted.getUTCFullYear()}${month}`;
}

export function bangkokDateKey(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const shifted = new Date(ms + BANGKOK_OFFSET_MS);
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${month}-${day}`;
}

export function formatReceiptNumber(yearMonth: string, sequence: number): string {
  if (!/^\d{6}$/.test(yearMonth)) throw new Error('receipt month must be YYYYMM');
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) throw new Error('receipt sequence is out of range');
  return `L2H-${yearMonth}-${String(sequence).padStart(4, '0')}`;
}

/** A new object. Later edits to the live letterhead do not change an issued receipt. */
export function issuerSnapshotFrom(rules: BusinessRules): ReceiptIssuerSnapshot {
  return {
    name: rules.receiptIssuer.name,
    address: rules.receiptIssuer.address,
    phone: rules.receiptIssuer.phone,
    taxId: rules.receiptIssuer.taxId,
    footerNote: rules.receiptIssuer.footerNote,
  };
}

function commissionOf(order: PayoutOrderFacts): number {
  if (order.claimStatus === 'RESOLVED_DISCOUNT' && order.adjustedCommissionFee !== null) return order.adjustedCommissionFee;
  if (order.claimStatus === 'RESOLVED_RETURN') return 0;
  return order.commission;
}

/** Seller net that may be queued. Null while the claim window is still open or the order is disputed. */
export function payoutAmount(order: PayoutOrderFacts, nowMs: number): number | null {
  if (order.status !== 'DELIVERED') return null;
  if (order.claimStatus === 'OPEN' || order.claimStatus === 'RESOLVED_RETURN') return null;
  if (order.payoutBatchId || order.settledAt) return null;
  if (!order.payoutEligibleAt || !Number.isFinite(nowMs)) return null;
  const deadline = Date.parse(order.payoutEligibleAt);
  if (!Number.isFinite(deadline) || !(nowMs > deadline)) return null;
  const net = order.claimStatus === 'RESOLVED_DISCOUNT' && order.adjustedSellerNetPayout !== null
    ? order.adjustedSellerNetPayout
    : order.sellerNet;
  if (!(net > 0)) return null;
  return roundThb(net);
}

export function buyerRefundDue(order: PayoutOrderFacts): number | null {
  if (order.refundedAt) return null;
  if (order.status === 'PICKUP_REJECTED' || order.status === 'CANCELLED_BY_BUYER') return roundThb(order.totalBuyerPay);
  if (order.claimStatus === 'RESOLVED_RETURN' || order.claimStatus === 'RESOLVED_DISCOUNT') {
    if (order.buyerRefundAmount === null || !(order.buyerRefundAmount > 0)) return null;
    return roundThb(order.buyerRefundAmount);
  }
  return null;
}

export function payoutReceiptDrafts(order: PayoutOrderFacts, issuer: ReceiptIssuerSnapshot): ReceiptDraft[] {
  const commission = roundThb(commissionOf(order));
  const delivery = roundThb(order.deliveryFee);
  const branchId = order.branchId ?? null;
  const net = order.claimStatus === 'RESOLVED_DISCOUNT' && order.adjustedSellerNetPayout !== null
    ? roundThb(order.adjustedSellerNetPayout)
    : roundThb(order.sellerNet);
  const summary: ReceiptDraft['lines'] = [
    { label: 'ค่าสินค้า', amount: roundThb(order.itemPrice) },
  ];
  if (order.claimStatus === 'RESOLVED_DISCOUNT' && order.buyerRefundAmount) {
    summary.push({ label: 'ส่วนลดเคลม', amount: roundThb(order.buyerRefundAmount) });
  }
  summary.push(
    { label: 'ค่าจัดส่ง', amount: delivery },
    { label: 'ผู้ขายรับสุทธิ', amount: net },
  );
  return [
    {
      kind: 'SELLER_COMMISSION',
      orderId: order.orderId,
      branchId,
      targetUid: order.sellerId,
      lines: [{ label: 'ค่าคอมมิชชัน', amount: commission }],
      total: commission,
      issuerSnapshot: issuer,
    },
    {
      kind: 'BUYER_DELIVERY',
      orderId: order.orderId,
      branchId,
      targetUid: order.buyerId,
      lines: [{ label: 'ค่าจัดส่ง', amount: delivery }],
      total: delivery,
      issuerSnapshot: issuer,
    },
    {
      kind: 'ORDER_SUMMARY',
      orderId: order.orderId,
      branchId,
      targetUid: order.buyerId,
      lines: summary,
      total: roundThb(order.totalBuyerPay),
      issuerSnapshot: issuer,
    },
  ];
}

export function returnDeliveryReceiptDraft(order: PayoutOrderFacts, issuer: ReceiptIssuerSnapshot): ReceiptDraft | null {
  if (order.claimStatus !== 'RESOLVED_RETURN') return null;
  if (order.returnFeeStatus !== 'PAID' && order.returnFeeStatus !== 'DEDUCTED') return null;
  if (order.returnDeliveryFee === null || !(order.returnDeliveryFee > 0)) return null;
  const amount = roundThb(order.returnDeliveryFee);
  return {
    kind: 'SELLER_RETURN_DELIVERY',
    orderId: order.orderId,
    branchId: order.branchId ?? null,
    targetUid: order.sellerId,
    lines: [{ label: 'ค่าส่งคืนสินค้า', amount }],
    total: amount,
    issuerSnapshot: issuer,
  };
}

export interface WalletOrderFacts {
  status: string;
  claimStatus: string;
  totalBuyerPay: number;
  sellerNet: number;
  commission: number;
  deliveryFee: number;
  itemPrice: number;
  adjustedCommissionFee: number | null;
  adjustedSellerNetPayout: number | null;
  buyerRefundAmount: number | null;
  payoutEligibleAt: string | null;
  payoutBatchId: string | null;
  settledAt: string | null;
}

export interface WalletBuckets {
  inTransit: number;
  awaitingWindow: number;
  disputed: number;
  readyToPay: number;
  companyCommission: number;
  companyDelivery: number;
}

function payableHeld(order: WalletOrderFacts): number {
  if (order.claimStatus === 'RESOLVED_DISCOUNT' && order.adjustedSellerNetPayout !== null) return order.adjustedSellerNetPayout;
  if (order.claimStatus === 'RESOLVED_RETURN' || order.status === 'PICKUP_REJECTED' || order.status === 'REFUNDED') return 0;
  if (order.status === 'SETTLED' || order.settledAt) return 0;
  return order.sellerNet;
}

export function walletBuckets(orders: readonly WalletOrderFacts[], nowMs: number): WalletBuckets {
  const buckets: WalletBuckets = {
    inTransit: 0,
    awaitingWindow: 0,
    disputed: 0,
    readyToPay: 0,
    companyCommission: 0,
    companyDelivery: 0,
  };
  for (const order of orders) {
    if (IN_TRANSIT.has(order.status)) buckets.inTransit = roundThb(buckets.inTransit + order.totalBuyerPay);
    if (order.status === 'DISPUTED' || order.claimStatus === 'OPEN') {
      buckets.disputed = roundThb(buckets.disputed + payableHeld(order));
    } else if (order.status === 'DELIVERED' && !order.payoutBatchId && !order.settledAt && order.payoutEligibleAt) {
      const deadline = Date.parse(order.payoutEligibleAt);
      const net = payableHeld(order);
      if (Number.isFinite(deadline) && nowMs > deadline && net > 0) buckets.readyToPay = roundThb(buckets.readyToPay + net);
      else if (Number.isFinite(deadline) && nowMs <= deadline) buckets.awaitingWindow = roundThb(buckets.awaitingWindow + net);
    }
    if (order.status === 'RESERVED' || order.status === 'EXPIRED' || order.status === 'CANCELLED') continue;
    if (order.claimStatus === 'RESOLVED_RETURN') {
      const refundedDelivery = order.buyerRefundAmount !== null && order.buyerRefundAmount > order.itemPrice;
      if (!refundedDelivery) buckets.companyDelivery = roundThb(buckets.companyDelivery + order.deliveryFee);
      continue;
    }
    if (order.status === 'PICKUP_REJECTED') continue;
    const commission = order.claimStatus === 'RESOLVED_DISCOUNT' && order.adjustedCommissionFee !== null
      ? order.adjustedCommissionFee
      : order.commission;
    buckets.companyCommission = roundThb(buckets.companyCommission + commission);
    buckets.companyDelivery = roundThb(buckets.companyDelivery + order.deliveryFee);
  }
  return buckets;
}

export interface PayInFact {
  orderId: string;
  status: string;
  totalBuyerPay: number;
  verifiedAt: string | null;
}

export function kshopDayPayIn(orders: readonly PayInFact[], date: string): { systemPayIn: number; orderIds: string[] } {
  const orderIds: string[] = [];
  let systemPayIn = 0;
  for (const order of orders) {
    if (!order.verifiedAt || bangkokDateKey(order.verifiedAt) !== date) continue;
    if (order.status === 'RESERVED' || order.status === 'EXPIRED' || order.status === 'CANCELLED') continue;
    orderIds.push(order.orderId);
    systemPayIn = roundThb(systemPayIn + order.totalBuyerPay);
  }
  return { systemPayIn, orderIds };
}

export function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export interface LedgerCsvRow {
  createdAt: string;
  orderId: string;
  branchId?: string | null;
  branchName?: string | null;
  type: string;
  amount: number;
  status: string;
  buyerId: string;
  sellerId: string;
  transRef: string;
}

/** UTF-8 BOM so Excel on Windows keeps Thai headers. */
export function ledgerCsv(rows: readonly LedgerCsvRow[]): string {
  const header = ['วันที่', 'ออเดอร์', 'สาขา', 'ประเภท', 'จำนวนเงิน', 'สถานะ', 'ผู้ซื้อ', 'ผู้ขาย', 'อ้างอิง'];
  const lines = [
    header.map(csvCell).join(','),
    ...rows.map((row) => [
      row.createdAt,
      row.orderId,
      row.branchName || row.branchId || '',
      row.type,
      row.amount.toFixed(2),
      row.status,
      row.buyerId,
      row.sellerId,
      row.transRef,
    ].map(csvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
