import { roundThb } from './pricing';

const CANCELLABLE = new Set(['PAID', 'ASSIGNED', 'ASSIGNED_TRIP']);

export function buyerCancelBeforePickupDecision(input: {
  orderStatus: string;
  tripStatus: string | null;
}): { ok: true } | { ok: false; message: string } {
  if (input.orderStatus === 'PICKED_UP') {
    return { ok: false, message: 'รถรับของไปแล้ว ยกเลิกออเดอร์นี้ไม่ได้' };
  }
  if (input.tripStatus === 'IN_PROGRESS' || input.tripStatus === 'COMPLETED') {
    return { ok: false, message: 'รถ EV ออกวิ่งรับของแล้ว ยกเลิกออเดอร์นี้ไม่ได้' };
  }
  if (CANCELLABLE.has(input.orderStatus)) return { ok: true };
  return { ok: false, message: 'ยกเลิกได้เฉพาะก่อนรถ EV เข้ารับของ' };
}

export interface CancelStop {
  orderId: string;
  userId: string;
}

export function tripAfterRemovingOrder<T extends CancelStop>(trip: {
  orderIds: readonly string[];
  participantIds: readonly string[];
  stops: readonly T[];
}, orderId: string): { orderIds: string[]; participantIds: string[]; stops: T[]; empty: boolean } {
  const stops = trip.stops.filter((stop) => stop.orderId !== orderId);
  const orderIds = trip.orderIds.filter((id) => id !== orderId);
  const keep = new Set(stops.map((stop) => stop.userId));
  const participantIds = trip.participantIds.filter((id) => keep.has(id));
  return { orderIds, participantIds, stops, empty: orderIds.length === 0 };
}

export interface BuyerCancelPlan {
  orderStatus: 'CANCELLED_BY_BUYER';
  productStatus: 'ACTIVE';
  buyerRefundAmount: number;
  sellerPayable: 0;
  companyRevenue: 0;
  buyerRefundPayable: number;
}

/** Product returns to the branch feed and the headquarters refund queue receives the full payment. */
export function buyerCancelPlan(totalBuyerPay: number): BuyerCancelPlan {
  const amount = roundThb(totalBuyerPay);
  return {
    orderStatus: 'CANCELLED_BY_BUYER',
    productStatus: 'ACTIVE',
    buyerRefundAmount: amount,
    sellerPayable: 0,
    companyRevenue: 0,
    buyerRefundPayable: amount,
  };
}

export type DeliveryStepKey = 'paid' | 'waiting' | 'transit' | 'done';

export const DELIVERY_STEPS: { key: DeliveryStepKey; label: string }[] = [
  { key: 'paid', label: 'รับออเดอร์แล้ว' },
  { key: 'waiting', label: 'รอรถ EV เข้ารับ' },
  { key: 'transit', label: 'อยู่ระหว่างขนส่ง' },
  { key: 'done', label: 'ส่งสินค้าเรียบร้อย' },
];

/** Current step, or -1 when the order is cancelled, disputed, or not on this path. */
export function deliveryStepIndex(status: string): number {
  if (status === 'PAID') return 0;
  if (status === 'ASSIGNED' || status === 'ASSIGNED_TRIP') return 1;
  if (status === 'PICKED_UP') return 2;
  if (status === 'DELIVERED' || status === 'SETTLED') return 3;
  return -1;
}

export function orderStatusBanner(input: {
  status: string;
  claimStatus: string;
  refundedAt: string | null;
}): string | null {
  if (input.refundedAt) return 'คืนเงินเรียบร้อย';
  if (input.status === 'CANCELLED_BY_BUYER' || input.status === 'PICKUP_REJECTED') {
    return 'ยกเลิกแล้ว — รอสำนักงานใหญ่คืนเงิน';
  }
  if (input.status === 'DISPUTED' || input.claimStatus === 'OPEN') return 'กำลังเคลม เงินผู้ขายถูกระงับ';
  if (input.status === 'REFUNDED') return 'ยกเลิกแล้ว — รอสำนักงานใหญ่คืนเงิน';
  return null;
}
