import {
  embedQrAmount,
  qrCrcIsValid,
  readQrAmount,
  type ItemSize,
} from '@local2hand/shared';

export interface BuyerQuoteResponse {
  productId: string;
  productTitle: string;
  size: ItemSize;
  itemPrice: number;
  distanceKm: number;
  isEstimatedDistance: boolean;
  deliveryFee: number;
  totalBuyerPay: number;
  alreadyReserved: boolean;
  orderId: string | null;
  reservedUntil: string | null;
}

export interface CheckoutSession {
  orderId: string;
  status: 'RESERVED';
  reservedUntil: string;
  productTitle: string;
  itemPrice: number;
  distanceKm: number;
  isEstimatedDistance: boolean;
  deliveryFee: number;
  totalBuyerPay: number;
  qrPayload: string | null;
  slipMockEnabled: boolean;
}

function money(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function readSize(value: unknown): ItemSize | null {
  return value === 'S' || value === 'M' || value === 'L' ? value : null;
}

function readTitle(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : 'สินค้า';
}

/** Embeds the buyer total. An empty or invalid raw payload means checkout shows instructions. */
export function buildPaymentQr(rawPayload: string, amountThb: number): string | null {
  const raw = rawPayload.trim();
  if (!raw) return null;
  try {
    const payload = embedQrAmount(raw, amountThb);
    if (!qrCrcIsValid(payload) || readQrAmount(payload) === null) return null;
    return payload;
  } catch {
    return null;
  }
}

export function presentBuyerQuote(input: {
  productId: string;
  productTitle: string;
  size: ItemSize;
  itemPrice: number;
  distanceKm: number;
  isEstimatedDistance: boolean;
  deliveryFee: number;
  totalBuyerPay: number;
  alreadyReserved?: boolean;
  orderId?: string | null;
  reservedUntil?: string | null;
}): BuyerQuoteResponse {
  return {
    productId: input.productId,
    productTitle: readTitle(input.productTitle),
    size: input.size,
    itemPrice: input.itemPrice,
    distanceKm: input.distanceKm,
    isEstimatedDistance: input.isEstimatedDistance,
    deliveryFee: input.deliveryFee,
    totalBuyerPay: input.totalBuyerPay,
    alreadyReserved: input.alreadyReserved === true,
    orderId: input.orderId ?? null,
    reservedUntil: input.reservedUntil ?? null,
  };
}

export function quoteFromStoredOrder(
  productId: string,
  orderId: string,
  data: Record<string, unknown>,
): BuyerQuoteResponse | null {
  const itemPrice = money(data.itemPrice);
  const deliveryFee = money(data.deliveryFee);
  const totalBuyerPay = money(data.totalBuyerPay);
  const distanceKm = money(data.routeDistanceKm);
  const size = readSize(data.size);
  const reservedUntil = typeof data.reservedUntil === 'string' ? data.reservedUntil : null;
  if (itemPrice === null || deliveryFee === null || totalBuyerPay === null || distanceKm === null || !size || !reservedUntil) {
    return null;
  }
  return presentBuyerQuote({
    productId,
    productTitle: readTitle(data.productTitle),
    size,
    itemPrice,
    distanceKm,
    isEstimatedDistance: data.isEstimatedDistance === true,
    deliveryFee,
    totalBuyerPay,
    alreadyReserved: true,
    orderId,
    reservedUntil,
  });
}

/** Callable payload for the payment screen. Private profile fields are never copied. */
export function toCheckoutSession(orderId: string, data: Record<string, unknown>): CheckoutSession | null {
  if (data.status !== 'RESERVED') return null;
  const itemPrice = money(data.itemPrice);
  const deliveryFee = money(data.deliveryFee);
  const totalBuyerPay = money(data.totalBuyerPay);
  const distanceKm = money(data.routeDistanceKm);
  const reservedUntil = typeof data.reservedUntil === 'string' ? data.reservedUntil : null;
  if (itemPrice === null || deliveryFee === null || totalBuyerPay === null || distanceKm === null || !reservedUntil) {
    return null;
  }
  const qrPayload = typeof data.qrPayload === 'string' && data.qrPayload.trim() ? data.qrPayload : null;
  return {
    orderId,
    status: 'RESERVED',
    reservedUntil,
    productTitle: readTitle(data.productTitle),
    itemPrice,
    distanceKm,
    isEstimatedDistance: data.isEstimatedDistance === true,
    deliveryFee,
    totalBuyerPay,
    qrPayload,
    slipMockEnabled: data.slipMockEnabled === true,
  };
}
