import { describe, expect, it } from 'vitest';
import { readQrAmount } from '@local2hand/shared';
import { buildPaymentQr, presentBuyerQuote, toCheckoutSession } from './checkoutView';

const STATIC_QR = '00020101021229370016A0000006770101110113006681234567853037645802TH';

describe('buyer checkout view', () => {
  it('returns the fee quote without coordinates or the seller address', () => {
    const quote = presentBuyerQuote({
      productId: 'p1',
      productTitle: 'สว่าน',
      size: 'M',
      itemPrice: 800,
      distanceKm: 6.2,
      isEstimatedDistance: true,
      deliveryFee: 22,
      totalBuyerPay: 822,
    });
    expect(quote.distanceKm).toBe(6.2);
    expect(quote.isEstimatedDistance).toBe(true);
    expect(Object.keys(quote)).not.toContain('lat');
    expect(Object.keys(quote)).not.toContain('lng');
    expect(JSON.stringify(quote)).not.toContain('exactAddress');
  });

  it('embeds the buyer total into a QR payload and omits a blank one', () => {
    const payload = buildPaymentQr(STATIC_QR, 822);
    expect(payload).not.toBeNull();
    expect(readQrAmount(payload ?? '')).toBe('822.00');
    expect(buildPaymentQr('   ', 822)).toBeNull();
    expect(buildPaymentQr('not-a-qr', 822)).toBeNull();
  });

  it('drops private fields when shaping the payment session', () => {
    const session = toCheckoutSession('order-1', {
      status: 'RESERVED',
      productTitle: 'พัดลม',
      itemPrice: 500,
      deliveryFee: 8,
      totalBuyerPay: 508,
      routeDistanceKm: 7.2,
      isEstimatedDistance: false,
      reservedUntil: '2026-12-13T12:15:00.000Z',
      qrPayload: null,
      slipMockEnabled: true,
      lat: 7.0086,
      lng: 100.4747,
      exactAddress: '123 secret lane',
      phone: '0812345678',
    });
    expect(session?.distanceKm).toBe(7.2);
    expect(session?.slipMockEnabled).toBe(true);
    const encoded = JSON.stringify(session);
    expect(encoded).not.toContain('7.0086');
    expect(encoded).not.toContain('secret lane');
    expect(encoded).not.toContain('0812345678');
  });
});
