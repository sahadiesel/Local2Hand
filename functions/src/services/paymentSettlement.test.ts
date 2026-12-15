import { describe, expect, it } from 'vitest';
import { businessRules, type OrderPaymentFacts, type SlipFacts } from '@local2hand/shared';
import { productReadyToSell, resolveKshopIdentity, settlementForVerifiedSlip } from './paymentSettlement';

const createdAt = Date.parse('2026-12-13T10:00:00+07:00');

function facts(overrides: Partial<OrderPaymentFacts> = {}): OrderPaymentFacts {
  return {
    status: 'RESERVED',
    itemPrice: 1000,
    commission: 100,
    deliveryFee: 11,
    totalBuyerPay: 1011,
    sellerNet: 900,
    createdAtMs: createdAt,
    ...overrides,
  };
}

function slip(overrides: Partial<SlipFacts> = {}): SlipFacts {
  return {
    transRef: 'TX-PHASE3',
    amountThb: 1011,
    receiverRef: businessRules.kshop.merchantRef,
    receiverName: 'Local2Hand',
    receiverBlob: '{}',
    slipTimeMs: createdAt + 60_000,
    ...overrides,
  };
}

describe('slip settlement', () => {
  it('marks the product SOLD and writes seller payable plus company revenue', () => {
    const result = settlementForVerifiedSlip({
      orderId: 'order-1',
      branchId: 'hatyai',
      party: { buyerId: 'buyer', sellerId: 'seller' },
      facts: facts(),
      slip: slip(),
      slipTimeIso: '2026-12-13T10:01:00.000Z',
      slipAlreadyUsed: false,
      merchantRef: businessRules.kshop.merchantRef,
      accountName: businessRules.kshop.storeName,
      provider: 'mock',
      slipStoragePath: 'order_slips/order-1/slip.jpg',
      nowIso: '2026-12-13T10:02:00.000Z',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.productUpdate).toEqual({
      status: 'SOLD',
      reservedUntil: null,
      updatedAt: '2026-12-13T10:02:00.000Z',
    });
    expect(result.plan.orderUpdate.status).toBe('PAID');
    expect(result.plan.sellerLedger.type).toBe('SELLER_PAYABLE');
    expect(result.plan.sellerLedger.amount).toBe(900);
    expect(result.plan.sellerLedger.branchId).toBe('hatyai');
    expect(result.plan.companyLedger.type).toBe('COMPANY_REVENUE');
    expect(result.plan.companyLedger.branchId).toBe('hatyai');
    expect(result.plan.companyLedger.amount).toBe(111);
    expect(result.plan.usedSlip.transRef).toBe('TX-PHASE3');
    expect(productReadyToSell({ status: 'RESERVED', reservedOrderId: 'order-1' }, 'order-1')).toBe(true);
    expect(productReadyToSell({ status: 'ACTIVE', reservedOrderId: null }, 'order-1')).toBe(false);
  });

  it('does not build a SOLD update when the amount or the receiver is wrong', () => {
    const mismatch = settlementForVerifiedSlip({
      orderId: 'order-1',
      branchId: 'hatyai',
      party: { buyerId: 'buyer', sellerId: 'seller' },
      facts: facts(),
      slip: slip({ amountThb: 1 }),
      slipTimeIso: '2026-12-13T10:01:00.000Z',
      slipAlreadyUsed: false,
      merchantRef: businessRules.kshop.merchantRef,
      accountName: businessRules.kshop.storeName,
      provider: 'mock',
      slipStoragePath: null,
      nowIso: '2026-12-13T10:02:00.000Z',
    });
    expect(mismatch).toEqual({ ok: false, reason: 'AMOUNT_MISMATCH' });

    const otherShop = settlementForVerifiedSlip({
      orderId: 'order-1',
      branchId: 'hatyai',
      party: { buyerId: 'buyer', sellerId: 'seller' },
      facts: facts(),
      slip: slip({ receiverRef: 'OTHER', receiverName: 'ร้านอื่น', receiverBlob: '{}' }),
      slipTimeIso: '2026-12-13T10:01:00.000Z',
      slipAlreadyUsed: false,
      merchantRef: businessRules.kshop.merchantRef,
      accountName: businessRules.kshop.storeName,
      provider: 'mock',
      slipStoragePath: null,
      nowIso: '2026-12-13T10:02:00.000Z',
    });
    expect(otherShop.ok).toBe(false);
  });

  it('prefers K SHOP identity from app config and falls back to the function config', () => {
    const fallback = { merchantRef: 'ENV-REF', accountName: 'Env Name' };
    expect(resolveKshopIdentity({ kshop: { merchantRef: ' DOC-REF ', storeName: 'ร้านในเอกสาร' } }, fallback)).toEqual({
      merchantRef: 'DOC-REF',
      accountName: 'ร้านในเอกสาร',
    });
    expect(resolveKshopIdentity({}, fallback)).toEqual(fallback);
    expect(resolveKshopIdentity({ kshop: { merchantRef: '  ', storeName: '' } }, fallback)).toEqual(fallback);
  });
});
