import { describe, expect, it } from 'vitest';
import { businessRules } from '../config/businessRules';
import { calcDeliveryFee } from './pricing';
import {
  claimDeadlineFromDelivery,
  claimEvidenceUrlsAccepted,
  claimWindowIsOpen,
  commissionUsesMinimum,
  discountLedgerPlan,
  returnLedgerPlan,
  settleDiscountClaim,
  settleReturnClaim,
} from './claimSettlement';

describe('discount claim commission', () => {
  it('recalculates 10 percent when the discounted price stays above the minimum', () => {
    const settlement = settleDiscountClaim({ itemPrice: 1000, agreedDiscountAmount: 200 });
    expect(settlement).toEqual({
      adjustedItemPrice: 800,
      adjustedCommissionFee: 80,
      adjustedSellerNetPayout: 720,
      buyerRefundAmount: 200,
    });
    expect(commissionUsesMinimum(800, businessRules)).toBe(false);
    expect(discountLedgerPlan(settlement, 20)).toMatchObject({
      sellerPayable: 720,
      companyRevenue: 100,
      buyerRefund: 200,
    });
  });

  it('uses the 50 THB minimum when 10 percent of the discounted price is lower', () => {
    const settlement = settleDiscountClaim({ itemPrice: 400, agreedDiscountAmount: 300 });
    expect(settlement.adjustedItemPrice).toBe(100);
    expect(Math.ceil(100 * 0.1)).toBe(10);
    expect(settlement.adjustedCommissionFee).toBe(50);
    expect(settlement.adjustedSellerNetPayout).toBe(50);
    expect(settlement.buyerRefundAmount).toBe(300);
    expect(commissionUsesMinimum(100, businessRules)).toBe(true);
  });

  it('keeps the seller net at zero when the minimum commission exceeds the discounted price', () => {
    const settlement = settleDiscountClaim({ itemPrice: 80, agreedDiscountAmount: 50 });
    expect(settlement.adjustedItemPrice).toBe(30);
    expect(settlement.adjustedCommissionFee).toBe(50);
    expect(settlement.adjustedSellerNetPayout).toBe(0);
  });
});

describe('return delivery fee', () => {
  it('charges the seller the same delivery formula as the buyer paid on the way out', () => {
    const rules = {
      ...businessRules,
      sizeSurchargeThb: { ...businessRules.sizeSurchargeThb, L: 25 },
    };
    const distanceKm = 6.2;
    const firstLeg = calcDeliveryFee(distanceKm, 'L', rules);
    const settlement = settleReturnClaim({
      itemPrice: 1400,
      originalDeliveryFee: firstLeg,
      routeDistanceKm: distanceKm,
      size: 'L',
      refundOriginalDelivery: false,
      rules,
    });
    expect(firstLeg).toBe(Math.ceil(6.2) * 1 + 25);
    expect(settlement.returnDeliveryFee).toBe(firstLeg);
    expect(settlement.buyerRefundAmount).toBe(1400);
    const withDelivery = settleReturnClaim({
      itemPrice: 1400,
      originalDeliveryFee: firstLeg,
      routeDistanceKm: distanceKm,
      size: 'L',
      refundOriginalDelivery: true,
      rules,
    });
    expect(withDelivery.buyerRefundAmount).toBe(1400 + firstLeg);
    expect(returnLedgerPlan({
      buyerRefundAmount: withDelivery.buyerRefundAmount,
      returnDeliveryFee: withDelivery.returnDeliveryFee,
      originalDeliveryFee: firstLeg,
      refundOriginalDelivery: true,
    })).toMatchObject({
      sellerPayable: 0,
      companyCommission: 0,
      companyRevenue: 0,
      buyerRefund: 1400 + firstLeg,
      sellerReturnFee: firstLeg,
    });
  });
});

describe('claim evidence paths', () => {
  it('accepts one to three photos under the order folder and leaves them out of the purge set', () => {
    const url = (path: string) => `https://firebasestorage.googleapis.com/v0/b/bucket/o/${encodeURIComponent(path)}?alt=media`;
    const first = url('claim_evidence/order-1/a.jpg');
    const second = url('claim_evidence/order-1/b.jpg');
    expect(claimEvidenceUrlsAccepted([first], 'order-1')).toBe(true);
    expect(claimEvidenceUrlsAccepted([first, second, url('claim_evidence/order-1/c.jpg')], 'order-1')).toBe(true);
    expect(claimEvidenceUrlsAccepted([first, second, url('claim_evidence/order-1/d.jpg'), url('claim_evidence/order-1/e.jpg')], 'order-1')).toBe(false);
    expect(claimEvidenceUrlsAccepted([url('trip_proofs/trip/order-1/pickup/a.jpg')], 'order-1')).toBe(false);
    expect(claimEvidenceUrlsAccepted([], 'order-1')).toBe(false);
  });
});

describe('24 hour claim window', () => {
  it('stays open through the exact deadline and closes one millisecond later', () => {
    const deliveredAt = '2026-12-13T10:00:00.000Z';
    const deadline = claimDeadlineFromDelivery(deliveredAt, 24);
    expect(deadline).toBe('2026-12-14T10:00:00.000Z');
    const deadlineMs = Date.parse(deadline);
    expect(claimWindowIsOpen(deadline, deadlineMs)).toBe(true);
    expect(claimWindowIsOpen(deadline, deadlineMs + 1)).toBe(false);
    expect(claimWindowIsOpen(deadline, Date.parse(deliveredAt))).toBe(true);
    expect(claimWindowIsOpen(null, deadlineMs)).toBe(false);
  });
});
