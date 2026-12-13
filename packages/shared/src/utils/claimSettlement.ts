import { businessRules, type BusinessRules } from '../config/businessRules';
import type { ClaimStatus, ItemSize, OrderClaim, ReturnFeeStatus } from '../types/schema';
import { isProtectedMediaPath, isPurgeableMediaPath, storagePathFromDownloadUrl } from './mediaPolicy';
import { calcCommission, calcDeliveryFee, roundThb } from './pricing';

export const CLAIM_EVIDENCE_MIN = 1;
export const CLAIM_EVIDENCE_MAX = 3;
const HOUR_MS = 3_600_000;

const CLAIM_STATUSES: readonly ClaimStatus[] = [
  'NONE',
  'OPEN',
  'RESOLVED_REJECTED',
  'RESOLVED_DISCOUNT',
  'RESOLVED_RETURN',
];

const RETURN_FEE_STATUSES: readonly ReturnFeeStatus[] = ['NONE', 'PENDING_SELLER_PAYMENT', 'PAID', 'DEDUCTED'];

export function emptyOrderClaim(): OrderClaim {
  return {
    status: 'NONE',
    openedAt: null,
    reason: null,
    evidenceImageUrls: [],
    agreedDiscountAmount: null,
    adjustedItemPrice: null,
    adjustedCommissionFee: null,
    adjustedSellerNetPayout: null,
    buyerRefundAmount: null,
    returnDeliveryFee: null,
    returnFeeStatus: 'NONE',
    returnFeeQrPayload: null,
    resolvedAt: null,
    adminNote: null,
  };
}

export function claimEvidenceUrlsAccepted(urls: readonly string[], orderId: string): boolean {
  if (!Number.isInteger(urls.length) || urls.length < CLAIM_EVIDENCE_MIN || urls.length > CLAIM_EVIDENCE_MAX) return false;
  const prefix = `claim_evidence/${orderId}/`;
  const paths = urls.map(storagePathFromDownloadUrl);
  if (paths.some((path) => path === null)) return false;
  const unique = new Set(paths);
  if (unique.size !== paths.length) return false;
  return paths.every((path) => {
    const value = path ?? '';
    return value.startsWith(prefix) && !isPurgeableMediaPath(value) && !isProtectedMediaPath(value);
  });
}

export function claimDeadlineFromDelivery(deliveredAtIso: string, claimWindowHours: number): string {
  const deliveredMs = Date.parse(deliveredAtIso);
  if (!Number.isFinite(deliveredMs)) throw new Error('deliveredAt must be a timestamp');
  if (!Number.isInteger(claimWindowHours) || claimWindowHours < 1) throw new Error('claim window must be a positive whole number of hours');
  return new Date(deliveredMs + claimWindowHours * HOUR_MS).toISOString();
}

/** True while `now` is still at or before the deadline. */
export function claimWindowIsOpen(deadlineIso: string | null, nowMs: number): boolean {
  if (!deadlineIso || !Number.isFinite(nowMs)) return false;
  const deadline = Date.parse(deadlineIso);
  return Number.isFinite(deadline) && nowMs <= deadline;
}

export interface DiscountSettlement {
  adjustedItemPrice: number;
  adjustedCommissionFee: number;
  adjustedSellerNetPayout: number;
  buyerRefundAmount: number;
}

/**
 * Price cut without a return.
 * Commission is recalculated on the price the buyer keeps.
 * Seller net never goes below zero when the minimum commission exceeds that price.
 */
export function settleDiscountClaim(input: {
  itemPrice: number;
  agreedDiscountAmount: number;
  rules?: BusinessRules;
}): DiscountSettlement {
  const rules = input.rules ?? businessRules;
  const itemPrice = roundThb(input.itemPrice);
  const agreedDiscountAmount = roundThb(input.agreedDiscountAmount);
  if (!(agreedDiscountAmount > 0) || agreedDiscountAmount > itemPrice) {
    throw new Error('agreed discount must be greater than 0 and at most the item price');
  }
  const adjustedItemPrice = roundThb(itemPrice - agreedDiscountAmount);
  const adjustedCommissionFee = calcCommission(adjustedItemPrice, rules);
  const adjustedSellerNetPayout = roundThb(Math.max(0, adjustedItemPrice - adjustedCommissionFee));
  return {
    adjustedItemPrice,
    adjustedCommissionFee,
    adjustedSellerNetPayout,
    buyerRefundAmount: agreedDiscountAmount,
  };
}

export interface DiscountLedgerPlan {
  sellerPayable: number;
  companyRevenue: number;
  companyCommission: number;
  companyDeliveryFee: number;
  buyerRefund: number;
}

/** Company keeps the original delivery fee. Commission follows the discounted price. */
export function discountLedgerPlan(settlement: DiscountSettlement, originalDeliveryFee: number): DiscountLedgerPlan {
  const companyDeliveryFee = roundThb(originalDeliveryFee);
  return {
    sellerPayable: settlement.adjustedSellerNetPayout,
    companyRevenue: roundThb(settlement.adjustedCommissionFee + companyDeliveryFee),
    companyCommission: settlement.adjustedCommissionFee,
    companyDeliveryFee,
    buyerRefund: settlement.buyerRefundAmount,
  };
}

export interface ReturnSettlement {
  returnDeliveryFee: number;
  buyerRefundAmount: number;
}

/** Return trip uses the same delivery formula as the buyer's first trip. */
export function settleReturnClaim(input: {
  itemPrice: number;
  originalDeliveryFee: number;
  routeDistanceKm: number;
  size: ItemSize;
  refundOriginalDelivery: boolean;
  rules?: BusinessRules;
}): ReturnSettlement {
  const rules = input.rules ?? businessRules;
  const returnDeliveryFee = calcDeliveryFee(input.routeDistanceKm, input.size, rules);
  const itemPrice = roundThb(input.itemPrice);
  const originalDeliveryFee = roundThb(input.originalDeliveryFee);
  const buyerRefundAmount = roundThb(itemPrice + (input.refundOriginalDelivery ? originalDeliveryFee : 0));
  return { returnDeliveryFee, buyerRefundAmount };
}

export interface ReturnLedgerPlan {
  sellerPayable: number;
  companyRevenue: number;
  companyCommission: number;
  companyDeliveryFee: number;
  buyerRefund: number;
  sellerReturnFee: number;
}

export function returnLedgerPlan(input: {
  buyerRefundAmount: number;
  returnDeliveryFee: number;
  originalDeliveryFee: number;
  refundOriginalDelivery: boolean;
}): ReturnLedgerPlan {
  const keptDelivery = input.refundOriginalDelivery ? 0 : roundThb(input.originalDeliveryFee);
  return {
    sellerPayable: 0,
    companyRevenue: keptDelivery,
    companyCommission: 0,
    companyDeliveryFee: keptDelivery,
    buyerRefund: roundThb(input.buyerRefundAmount),
    sellerReturnFee: roundThb(input.returnDeliveryFee),
  };
}

/** True when the minimum commission, not the percent, sets the fee. */
export function commissionUsesMinimum(price: number, rules: BusinessRules = businessRules): boolean {
  return Math.ceil(price * rules.commissionRate) < rules.minCommissionThb;
}

function moneyOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? roundThb(value) : null;
}

export function readOrderClaim(value: unknown): OrderClaim {
  const raw = value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
  const status = CLAIM_STATUSES.includes(raw.status as ClaimStatus) ? raw.status as ClaimStatus : 'NONE';
  const returnFeeStatus = RETURN_FEE_STATUSES.includes(raw.returnFeeStatus as ReturnFeeStatus)
    ? raw.returnFeeStatus as ReturnFeeStatus
    : 'NONE';
  const evidence = Array.isArray(raw.evidenceImageUrls)
    ? raw.evidenceImageUrls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
    : [];
  return {
    status,
    openedAt: typeof raw.openedAt === 'string' ? raw.openedAt : null,
    reason: typeof raw.reason === 'string' ? raw.reason : null,
    evidenceImageUrls: evidence,
    agreedDiscountAmount: moneyOrNull(raw.agreedDiscountAmount),
    adjustedItemPrice: moneyOrNull(raw.adjustedItemPrice),
    adjustedCommissionFee: moneyOrNull(raw.adjustedCommissionFee),
    adjustedSellerNetPayout: moneyOrNull(raw.adjustedSellerNetPayout),
    buyerRefundAmount: moneyOrNull(raw.buyerRefundAmount),
    returnDeliveryFee: moneyOrNull(raw.returnDeliveryFee),
    returnFeeStatus,
    returnFeeQrPayload: typeof raw.returnFeeQrPayload === 'string' && raw.returnFeeQrPayload.trim()
      ? raw.returnFeeQrPayload
      : null,
    resolvedAt: typeof raw.resolvedAt === 'string' ? raw.resolvedAt : null,
    adminNote: typeof raw.adminNote === 'string' ? raw.adminNote : null,
  };
}
