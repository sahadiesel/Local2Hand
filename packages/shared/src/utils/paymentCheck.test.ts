import { describe, expect, it } from 'vitest';
import { businessRules } from '../config/businessRules';
import { evaluateSlipPayment, maskedAccountMatches, partialNameMatches, type OrderPaymentFacts, type SlipFacts } from './paymentCheck';

const createdAt = Date.parse('2026-12-13T10:00:00+07:00');

function order(overrides: Partial<OrderPaymentFacts> = {}): OrderPaymentFacts {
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
    transRef: 'TX1',
    amountThb: 1011,
    receiverRef: businessRules.kshop.merchantRef,
    receiverName: 'someone else',
    receiverBlob: '{}',
    slipTimeMs: createdAt + 60_000,
    ...overrides,
  };
}

function decide(overrides: {
  order?: Partial<OrderPaymentFacts>;
  slip?: Partial<SlipFacts>;
  slipAlreadyUsed?: boolean;
} = {}) {
  return evaluateSlipPayment({
    order: order(overrides.order),
    slip: slip(overrides.slip),
    slipAlreadyUsed: overrides.slipAlreadyUsed ?? false,
    merchantRef: businessRules.kshop.merchantRef,
    accountName: businessRules.kshop.storeName,
  });
}

describe('evaluateSlipPayment', () => {
  it('accepts a slip that matches the receiver, the satang amount, and a later time', () => {
    expect(decide()).toEqual({ ok: true });
    expect(decide({ slip: { amountThb: 1011.0 } })).toEqual({ ok: true });
    expect(decide({
      slip: { receiverRef: 'OTHER', receiverName: 'ร้าน Local2Hand' },
    })).toEqual({ ok: true });
  });

  it('rejects each of the four gates', () => {
    expect(decide({ slip: { receiverRef: 'OTHER', receiverName: 'อื่น' } }).reason).toBe('RECEIVER_MISMATCH');
    expect(decide({ slip: { amountThb: 1011.01 } }).reason).toBe('AMOUNT_MISMATCH');
    expect(decide({ slipAlreadyUsed: true }).reason).toBe('SLIP_REUSED');
    expect(decide({ slip: { slipTimeMs: createdAt } }).reason).toBe('SLIP_TOO_OLD');
    expect(decide({ slip: { slipTimeMs: createdAt - 1 } }).reason).toBe('SLIP_TOO_OLD');
  });

  it('matches a masked account and a shortened name, and skips an empty field', () => {
    expect(maskedAccountMatches('9999991234', 'XXX-X-XX123-4')).toBe(true);
    expect(maskedAccountMatches('9999991234', 'XXXXXX1235')).toBe(false);
    expect(maskedAccountMatches('9999991234', 'xxxxxx')).toBe(false);
    expect(maskedAccountMatches('9999991234', '')).toBe(false);
    expect(partialNameMatches('นาย สวัสดี ครับ', 'นาย สวัสดี ค')).toBe(true);
    expect(partialNameMatches('Local2Hand', null)).toBe(false);
    expect(decide({
      slip: {
        receiverRef: null,
        receiverName: null,
        receiverAccount: 'xxx-x-x3109-x',
        receiverProxy: '',
        ref1: '',
        toMerchantId: null,
        receiverBlob: '{}',
      },
    }).reason).toBe('RECEIVER_MISMATCH');
    expect(decide({
      slip: { receiverRef: null, receiverName: 'Local2H', receiverBlob: '{}' },
    })).toEqual({ ok: true });
    expect(decide({
      slip: {
        receiverRef: null,
        receiverName: null,
        receiverBlob: '{}',
        ref1: businessRules.kshop.merchantRef,
      },
    })).toEqual({ ok: true });
  });

  it('does not mark an unbalanced or non-payable order as paid', () => {
    expect(decide({ order: { status: 'PAID' } }).reason).toBe('ORDER_NOT_PAYABLE');
    expect(decide({ order: { status: 'PENDING_PAYMENT' } }).reason).toBe('ORDER_NOT_PAYABLE');
    expect(decide({ order: { status: 'EXPIRED' } }).reason).toBe('ORDER_NOT_PAYABLE');
    expect(decide({ order: { status: 'CANCELLED' } }).reason).toBe('ORDER_NOT_PAYABLE');
    expect(decide({ order: { sellerNet: 1 } }).reason).toBe('ORDER_TOTALS_INVALID');
    expect(decide({ order: { sellerNet: -10, commission: 1010 } }).reason).toBe('ORDER_TOTALS_INVALID');
    expect(decide({ slip: { slipTimeMs: null } }).reason).toBe('SLIP_TIME_INVALID');
  });
});
