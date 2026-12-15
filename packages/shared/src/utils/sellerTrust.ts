import type { SellerStats } from '../types/schema';

export function emptySellerStats(): SellerStats {
  return { completedSalesCount: 0, claimCount: 0, reviewCount: 0, averageRating: 0 };
}

export function readSellerStats(value: unknown): SellerStats {
  if (!value || typeof value !== 'object') return emptySellerStats();
  const raw = value as Record<string, unknown>;
  const count = (key: keyof SellerStats) => (
    typeof raw[key] === 'number' && Number.isFinite(raw[key]) && (raw[key] as number) >= 0
      ? Math.floor(raw[key] as number)
      : 0
  );
  const average = typeof raw.averageRating === 'number' && Number.isFinite(raw.averageRating) && raw.averageRating >= 0
    ? raw.averageRating
    : 0;
  return {
    completedSalesCount: count('completedSalesCount'),
    claimCount: count('claimCount'),
    reviewCount: count('reviewCount'),
    averageRating: average,
  };
}

export function recordCompletedSale(stats: SellerStats): SellerStats {
  return { ...stats, completedSalesCount: stats.completedSalesCount + 1 };
}

export function recordClaim(stats: SellerStats): SellerStats {
  return { ...stats, claimCount: stats.claimCount + 1 };
}

export function recordReview(stats: SellerStats, rating: number): SellerStats {
  const reviewCount = stats.reviewCount + 1;
  const averageRating = Math.round(((stats.averageRating * stats.reviewCount) + rating) * 100 / reviewCount) / 100;
  return { ...stats, reviewCount, averageRating };
}

/** Claim cases per 100 completed sales. Zero until the seller has a completed sale. */
export function claimRatePercent(stats: SellerStats): number {
  if (stats.completedSalesCount <= 0) return 0;
  return Math.round((stats.claimCount / stats.completedSalesCount) * 1000) / 10;
}

export function sellerListingEditDenial(status: string): string | null {
  if (status === 'RESERVED' || status === 'SOLD') {
    return 'สินค้าถูกจองหรือขายแล้ว แก้ราคาหรือยกเลิกการลงขายไม่ได้';
  }
  if (status === 'PENDING_APPROVAL' || status === 'ACTIVE') return null;
  return 'แก้ราคาหรือยกเลิกการลงขายได้เฉพาะสินค้าที่รอตรวจหรือกำลังขาย';
}

export function listingPriceAccepted(price: number): boolean {
  return Number.isFinite(price) && price > 0;
}

const REVIEWABLE = new Set(['DELIVERED', 'SETTLED']);

export function sellerReviewDenial(input: { orderStatus: string; alreadyReviewed: boolean; isBuyer: boolean }): string | null {
  if (!input.isBuyer) return 'เฉพาะผู้ซื้อของออเดอร์นี้';
  if (input.alreadyReviewed) return 'รีวิวออเดอร์นี้แล้ว';
  if (!REVIEWABLE.has(input.orderStatus)) return 'ให้คะแนนได้หลังได้รับสินค้าแล้ว';
  return null;
}

export function ratingAccepted(rating: number): boolean {
  return Number.isInteger(rating) && rating >= 1 && rating <= 5;
}
