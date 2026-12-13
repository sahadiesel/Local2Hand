import { describe, expect, it } from 'vitest';
import { businessRules } from '../config/businessRules';
import {
  calcBuyerPay,
  calcCommission,
  calcDeliveryFee,
  calcSellerNet,
  quoteOrder,
  toSatang,
} from './pricing';

describe('pricing', () => {
  it('charges 10% commission and never less than 50 THB', () => {
    expect(calcCommission(100)).toBe(50);
    expect(calcCommission(500)).toBe(50);
    expect(calcCommission(1000)).toBe(100);
    expect(calcCommission(1400)).toBe(140);
    expect(calcCommission(500.1)).toBe(51);
  });

  it('rounds driving distance up and charges 1 THB per km by default', () => {
    expect(calcDeliveryFee(10)).toBe(10);
    expect(calcDeliveryFee(10.2)).toBe(11);
    expect(calcDeliveryFee(12.1)).toBe(13);
    expect(calcDeliveryFee(0.01)).toBe(1);
  });

  it('adds a configurable size surcharge and minimum delivery fee', () => {
    const rules = {
      ...businessRules,
      minDeliveryFeeThb: 10,
      sizeSurchargeThb: { S: 0, M: 20, L: 40 },
    };
    expect(calcDeliveryFee(3, 'M', rules)).toBe(30);
    expect(calcDeliveryFee(12, 'L', rules)).toBe(52);
  });

  it('computes what the buyer pays and what the seller keeps', () => {
    expect(calcBuyerPay(1400, 13)).toBe(1413);
    expect(calcSellerNet(1400)).toBe(1260);
    expect(calcSellerNet(100)).toBe(50);
    expect(quoteOrder(1000, 12.1)).toEqual({
      itemPrice: 1000,
      commission: 100,
      deliveryFee: 13,
      totalBuyerPay: 1013,
      sellerNet: 900,
      size: 'S',
      routeDistanceKm: 12.1,
    });
  });

  it('compares money at satang resolution', () => {
    expect(toSatang(1)).toBe(100);
    expect(toSatang(1.1)).toBe(110);
    expect(toSatang(0.1 + 0.2)).toBe(30);
  });

  it('rejects negative inputs', () => {
    expect(() => calcCommission(-1)).toThrow();
    expect(() => calcDeliveryFee(-0.1)).toThrow();
  });
});
