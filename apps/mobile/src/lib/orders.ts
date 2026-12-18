import { readOrderClaim, type ItemSize, type OrderClaim, type OrderStatus } from '@local2hand/shared';

export interface QuoteView {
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

export interface PickupReadyView {
  windowText: string;
  note: string;
  readyAt: string;
}

export interface OrderView {
  id: string;
  productId: string;
  productTitle: string;
  productPhotoUrl: string | null;
  buyerId: string;
  sellerId: string;
  itemPrice: number;
  commission: number;
  deliveryFee: number;
  totalBuyerPay: number;
  sellerNet: number;
  distanceKm: number;
  isEstimatedDistance: boolean;
  size: ItemSize;
  status: OrderStatus | string;
  claimDeadlineAt: string | null;
  payoutEligibleAt: string | null;
  claim: OrderClaim;
  payoutSlipUrl: string | null;
  settledAt: string | null;
  buyerRefundSlipUrl: string | null;
  refundedAt: string | null;
  buyerCancelReason: string | null;
  reservedUntilMs: number | null;
  qrPayload: string | null;
  slipMockEnabled: boolean;
  pickupReady: PickupReadyView | null;
  paymentTransRef: string | null;
  imagesPurgedAt: string | null;
  createdAtMs: number;
}

export const ORDER_STATUS_LABEL: Record<string, string> = {
  RESERVED: 'รอชำระเงิน',
  EXPIRED: 'หมดเวลาจอง',
  PAID: 'ชำระเงินแล้ว',
  ASSIGNED: 'กำลังจัดรอบ',
  ASSIGNED_TRIP: 'จัดรอบรถแล้ว',
  PICKED_UP: 'รับของแล้ว',
  DELIVERED: 'ส่งแล้ว',
  PICKUP_REJECTED: 'ปฏิเสธรับของ',
  DISPUTED: 'กำลังเคลม',
  SETTLED: 'โอนเงินให้ผู้ขายแล้ว',
  CANCELLED: 'ยกเลิกแล้ว',
  CANCELLED_BY_BUYER: 'ยกเลิกแล้ว รอคืนเงิน',
  REFUNDED: 'คืนเงินแล้ว',
};

function money(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function httpsUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') ? value : null;
}

function epoch(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function formatKm(km: number, estimated: boolean): string {
  const rounded = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 }).format(km);
  return estimated ? `ประมาณ ${rounded} กม.` : `${rounded} กม.`;
}

export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function readQuote(data: unknown): QuoteView | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const itemPrice = money(raw.itemPrice);
  const deliveryFee = money(raw.deliveryFee);
  const totalBuyerPay = money(raw.totalBuyerPay);
  const distanceKm = money(raw.distanceKm);
  const size = raw.size === 'S' || raw.size === 'M' || raw.size === 'L' ? raw.size : null;
  if (typeof raw.productId !== 'string' || itemPrice === null || deliveryFee === null || totalBuyerPay === null || distanceKm === null || !size) {
    return null;
  }
  return {
    productId: raw.productId,
    productTitle: text(raw.productTitle, 'สินค้า'),
    size,
    itemPrice,
    distanceKm,
    isEstimatedDistance: raw.isEstimatedDistance === true,
    deliveryFee,
    totalBuyerPay,
    alreadyReserved: raw.alreadyReserved === true,
    orderId: typeof raw.orderId === 'string' ? raw.orderId : null,
    reservedUntil: typeof raw.reservedUntil === 'string' ? raw.reservedUntil : null,
  };
}

export function readCreatedOrderId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const orderId = (data as { orderId?: unknown }).orderId;
  return typeof orderId === 'string' ? orderId : null;
}

function readPickup(value: unknown): PickupReadyView | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { windowText?: unknown; note?: unknown; readyAt?: unknown };
  if (typeof raw.windowText !== 'string' || typeof raw.readyAt !== 'string') return null;
  return { windowText: raw.windowText, note: typeof raw.note === 'string' ? raw.note : '', readyAt: raw.readyAt };
}

export function readOrder(id: string, data: Record<string, unknown>): OrderView | null {
  const itemPrice = money(data.itemPrice);
  const totalBuyerPay = money(data.totalBuyerPay);
  if (typeof data.buyerId !== 'string' || typeof data.sellerId !== 'string' || itemPrice === null || totalBuyerPay === null) {
    return null;
  }
  const payment = data.payment && typeof data.payment === 'object' ? data.payment as { transRef?: unknown } : null;
  const photo = data.productPhotoUrl;
  return {
    id,
    productId: text(data.productId, ''),
    productTitle: text(data.productTitle, 'สินค้า'),
    productPhotoUrl: typeof photo === 'string' && /^https:\/\//.test(photo) ? photo : null,
    buyerId: data.buyerId,
    sellerId: data.sellerId,
    itemPrice,
    commission: money(data.commission) ?? 0,
    deliveryFee: money(data.deliveryFee) ?? 0,
    totalBuyerPay,
    sellerNet: money(data.sellerNet) ?? 0,
    distanceKm: money(data.routeDistanceKm) ?? 0,
    isEstimatedDistance: data.isEstimatedDistance === true,
    size: data.size === 'M' || data.size === 'L' ? data.size : 'S',
    status: text(data.status, ''),
    claimDeadlineAt: typeof data.claimDeadlineAt === 'string' ? data.claimDeadlineAt : null,
    payoutEligibleAt: typeof data.payoutEligibleAt === 'string' ? data.payoutEligibleAt : null,
    claim: readOrderClaim(data.claim),
    payoutSlipUrl: httpsUrl(data.payoutSlipUrl),
    settledAt: typeof data.settledAt === 'string' ? data.settledAt : null,
    buyerRefundSlipUrl: httpsUrl(data.buyerRefundSlipUrl),
    refundedAt: typeof data.refundedAt === 'string' ? data.refundedAt : null,
    buyerCancelReason: typeof data.buyerCancelReason === 'string' ? data.buyerCancelReason : null,
    reservedUntilMs: epoch(data.reservedUntil),
    qrPayload: typeof data.qrPayload === 'string' && data.qrPayload.trim() ? data.qrPayload : null,
    slipMockEnabled: data.slipMockEnabled === true,
    pickupReady: readPickup(data.pickupReady),
    paymentTransRef: payment && typeof payment.transRef === 'string' ? payment.transRef : null,
    imagesPurgedAt: typeof data.imagesPurgedAt === 'string' ? data.imagesPurgedAt : null,
    createdAtMs: epoch(data.createdAt) ?? 0,
  };
}

/** Mock slip JSON accepted only when the function provider is `mock`. */
export function mockSlipPayload(input: {
  amount: number;
  createdAtMs: number;
  merchantRef: string;
  storeName: string;
}): string {
  const when = new Date(Math.max(Date.now(), input.createdAtMs + 60_000)).toISOString();
  return JSON.stringify({
    data: {
      transRef: `MOCK${Date.now()}`,
      date: when,
      amount: { amount: input.amount, currency: 'THB' },
      receiver: {
        displayName: input.storeName,
        account: {
          name: { th: input.storeName },
          proxy: { type: 'BILLERID', account: input.merchantRef },
        },
      },
    },
  });
}
