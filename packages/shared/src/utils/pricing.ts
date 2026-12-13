import { businessRules, type BusinessRules } from '../config/businessRules';
import type { ItemSize } from '../types/schema';

function assertNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a non-negative finite number`);
  }
}

/** Integer satang, rounded half away from the binary noise around 2 decimal places. */
export function toSatang(thb: number): number {
  if (!Number.isFinite(thb)) throw new Error('Amount must be a finite number');
  return Math.round(thb * 100);
}

export function roundThb(thb: number): number {
  return toSatang(thb) / 100;
}

/** `max(minCommission, ceil(itemPrice * rate))`. Default: 10% and at least 50 THB. */
export function calcCommission(itemPrice: number, rules: BusinessRules = businessRules): number {
  assertNonNegative(itemPrice, 'itemPrice');
  return Math.max(rules.minCommissionThb, Math.ceil(itemPrice * rules.commissionRate));
}

/**
 * `max(minDeliveryFee, ceil(routeKm) * ratePerKm) + sizeSurcharge`.
 * With the default config this is `ceil(routeKm) * 1`.
 */
export function calcDeliveryFee(
  routeDistanceKm: number,
  size: ItemSize = 'S',
  rules: BusinessRules = businessRules,
): number {
  assertNonNegative(routeDistanceKm, 'routeDistanceKm');
  const surcharge = rules.sizeSurchargeThb[size];
  if (!Number.isFinite(surcharge)) throw new Error(`Unknown item size: ${size}`);
  const distanceFee = Math.ceil(routeDistanceKm) * rules.deliveryRatePerKm;
  return Math.max(rules.minDeliveryFeeThb, distanceFee) + surcharge;
}

/** Buyer pays item price plus delivery fee. */
export function calcBuyerPay(itemPrice: number, deliveryFee: number): number {
  assertNonNegative(itemPrice, 'itemPrice');
  assertNonNegative(deliveryFee, 'deliveryFee');
  return roundThb(itemPrice + deliveryFee);
}

/** Seller receives item price minus commission. */
export function calcSellerNet(itemPrice: number, rules: BusinessRules = businessRules): number {
  return roundThb(itemPrice - calcCommission(itemPrice, rules));
}

export interface PriceQuote {
  itemPrice: number;
  commission: number;
  deliveryFee: number;
  totalBuyerPay: number;
  sellerNet: number;
  size: ItemSize;
  routeDistanceKm: number;
}

export function quoteOrder(
  itemPrice: number,
  routeDistanceKm: number,
  size: ItemSize = 'S',
  rules: BusinessRules = businessRules,
): PriceQuote {
  const commission = calcCommission(itemPrice, rules);
  const deliveryFee = calcDeliveryFee(routeDistanceKm, size, rules);
  return {
    itemPrice,
    commission,
    deliveryFee,
    totalBuyerPay: calcBuyerPay(itemPrice, deliveryFee),
    sellerNet: calcSellerNet(itemPrice, rules),
    size,
    routeDistanceKm,
  };
}
