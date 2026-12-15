import { describe, expect, it } from 'vitest';
import { businessRules } from '../config/businessRules';
import { claimDeadlineFromDelivery } from './claimSettlement';
import {
  buyerRefundDue,
  formatReceiptNumber,
  issuerSnapshotFrom,
  ledgerCsv,
  payoutAmount,
  payoutReceiptDrafts,
  type PayoutOrderFacts,
} from './payoutPolicy';

function order(overrides: Partial<PayoutOrderFacts> = {}): PayoutOrderFacts {
  return {
    orderId: 'order-1',
    buyerId: 'buyer',
    sellerId: 'seller',
    status: 'DELIVERED',
    claimStatus: 'NONE',
    itemPrice: 1000,
    commission: 100,
    deliveryFee: 20,
    totalBuyerPay: 1020,
    sellerNet: 900,
    adjustedCommissionFee: null,
    adjustedSellerNetPayout: null,
    buyerRefundAmount: null,
    returnDeliveryFee: null,
    returnFeeStatus: 'NONE',
    payoutEligibleAt: '2026-12-14T10:00:00.000Z',
    payoutBatchId: null,
    settledAt: null,
    refundedAt: null,
    ...overrides,
  };
}

describe('payout queue eligibility', () => {
  const deliveredAt = '2026-12-13T10:00:00.000Z';
  const deadline = claimDeadlineFromDelivery(deliveredAt, 24);
  const atDeadline = Date.parse(deadline);

  it('keeps an order out of the queue until the 24 hour window has passed', () => {
    const row = order({ payoutEligibleAt: deadline });
    expect(payoutAmount(row, atDeadline - 60_000)).toBeNull();
    expect(payoutAmount(row, atDeadline)).toBeNull();
    expect(payoutAmount(row, atDeadline + 1)).toBe(900);
  });

  it('never queues a disputed order', () => {
    const later = atDeadline + 60_000;
    expect(payoutAmount(order({ status: 'DISPUTED', claimStatus: 'OPEN', payoutEligibleAt: deadline }), later)).toBeNull();
    expect(payoutAmount(order({ status: 'DELIVERED', claimStatus: 'OPEN', payoutEligibleAt: deadline }), later)).toBeNull();
  });

  it('uses the discounted seller net after a price cut', () => {
    const amount = payoutAmount(order({
      claimStatus: 'RESOLVED_DISCOUNT',
      sellerNet: 900,
      adjustedSellerNetPayout: 720,
      adjustedCommissionFee: 80,
      buyerRefundAmount: 200,
      payoutEligibleAt: deadline,
    }), atDeadline + 1);
    expect(amount).toBe(720);
  });
});

describe('receipt letterhead snapshot', () => {
  it('copies the issuer so a later settings edit leaves the issued receipt unchanged', () => {
    const rules = {
      ...businessRules,
      receiptIssuer: { ...businessRules.receiptIssuer, name: 'ร้านเดิม', phone: '074000111' },
    };
    const snapshot = issuerSnapshotFrom(rules);
    rules.receiptIssuer.name = 'ร้านใหม่';
    rules.receiptIssuer.phone = '074000222';
    expect(snapshot).toEqual({
      name: 'ร้านเดิม',
      address: '',
      phone: '074000111',
      taxId: '',
      footerNote: '',
    });
    const drafts = payoutReceiptDrafts(order(), snapshot);
    expect(drafts.map((draft) => draft.kind)).toEqual(['SELLER_COMMISSION', 'BUYER_DELIVERY', 'ORDER_SUMMARY']);
    expect(drafts.every((draft) => draft.issuerSnapshot.name === 'ร้านเดิม')).toBe(true);
    expect(drafts[0]?.targetUid).toBe('seller');
    expect(drafts[1]?.targetUid).toBe('buyer');
    expect(formatReceiptNumber('202612', 1)).toBe('L2H-202612-0001');
  });
});

describe('buyer refund due', () => {
  it('refunds the full buyer total after a rejected pickup and the claim amount after a return', () => {
    expect(buyerRefundDue(order({ status: 'PICKUP_REJECTED' }))).toBe(1020);
    expect(buyerRefundDue(order({ status: 'REFUNDED', claimStatus: 'RESOLVED_RETURN', buyerRefundAmount: 1000 }))).toBe(1000);
    expect(buyerRefundDue(order({ claimStatus: 'RESOLVED_DISCOUNT', buyerRefundAmount: 200 }))).toBe(200);
    expect(buyerRefundDue(order({ status: 'PICKUP_REJECTED', refundedAt: '2026-12-14T00:00:00.000Z' }))).toBeNull();
    expect(buyerRefundDue(order({ status: 'CANCELLED_BY_BUYER' }))).toBe(1020);
    expect(buyerRefundDue(order({ status: 'CANCELLED_BY_BUYER', refundedAt: '2026-12-14T00:00:00.000Z' }))).toBeNull();
  });
});

describe('ledger csv', () => {
  it('starts with a UTF-8 BOM and keeps a comma inside quotes', () => {
    const csv = ledgerCsv([{
      createdAt: '2026-12-13T00:00:00.000Z',
      orderId: 'order-1',
      type: 'PAY_OUT',
      amount: 720,
      status: 'SETTLED',
      buyerId: 'buyer',
      sellerId: 'seller',
      transRef: 'payout:batch,1',
    }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.includes('วันที่')).toBe(true);
    expect(csv.includes('สาขา')).toBe(true);
    expect(csv.includes('"payout:batch,1"')).toBe(true);
  });
});
