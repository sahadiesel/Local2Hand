import { describe, expect, it } from 'vitest';
import { filterBranchCatalog } from './catalogFilter';
import { buyerCancelBeforePickupDecision, buyerCancelPlan, tripAfterRemovingOrder } from './buyerCancel';
import {
  claimRatePercent,
  listingPriceAccepted,
  recordClaim,
  recordCompletedSale,
  recordReview,
  sellerListingEditDenial,
  sellerReviewDenial,
  emptySellerStats,
} from './sellerTrust';

const card = (extra: Partial<{
  title: string;
  description: string;
  category: string;
  price: number;
  createdAt: string;
  branchId: string | null;
  status: string;
}> = {}) => ({
  title: 'เก้าอี้',
  description: 'ไม้สัก',
  category: 'เฟอร์นิเจอร์',
  price: 500,
  createdAt: '2026-12-01T00:00:00.000Z',
  branchId: 'hatyai',
  status: 'ACTIVE',
  ...extra,
});

describe('seller listing edits', () => {
  it('refuses a price change or a delist after the item is reserved or sold', () => {
    expect(sellerListingEditDenial('PENDING_APPROVAL')).toBeNull();
    expect(sellerListingEditDenial('ACTIVE')).toBeNull();
    expect(sellerListingEditDenial('RESERVED')).toBe('สินค้าถูกจองหรือขายแล้ว แก้ราคาหรือยกเลิกการลงขายไม่ได้');
    expect(sellerListingEditDenial('SOLD')).toBe('สินค้าถูกจองหรือขายแล้ว แก้ราคาหรือยกเลิกการลงขายไม่ได้');
    expect(listingPriceAccepted(0)).toBe(false);
    expect(listingPriceAccepted(150)).toBe(true);
  });
});

describe('buyer cancel before pickup', () => {
  it('returns the product to the feed and queues a full refund, and refuses a picked-up order', () => {
    expect(buyerCancelBeforePickupDecision({ orderStatus: 'PAID', tripStatus: null }).ok).toBe(true);
    expect(buyerCancelBeforePickupDecision({ orderStatus: 'ASSIGNED_TRIP', tripStatus: 'PLANNED' }).ok).toBe(true);
    const picked = buyerCancelBeforePickupDecision({ orderStatus: 'PICKED_UP', tripStatus: 'IN_PROGRESS' });
    expect(picked.ok).toBe(false);
    const moving = buyerCancelBeforePickupDecision({ orderStatus: 'ASSIGNED_TRIP', tripStatus: 'IN_PROGRESS' });
    expect(moving.ok).toBe(false);
    const plan = buyerCancelPlan(1111);
    expect(plan).toEqual({
      orderStatus: 'CANCELLED_BY_BUYER',
      productStatus: 'ACTIVE',
      buyerRefundAmount: 1111,
      sellerPayable: 0,
      companyRevenue: 0,
      buyerRefundPayable: 1111,
    });
    const trip = tripAfterRemovingOrder({
      orderIds: ['order-1', 'order-2'],
      participantIds: ['buyer-1', 'seller-1', 'buyer-2'],
      stops: [
        { orderId: 'order-1', userId: 'seller-1' },
        { orderId: 'order-1', userId: 'buyer-1' },
        { orderId: 'order-2', userId: 'buyer-2' },
      ],
    }, 'order-1');
    expect(trip.orderIds).toEqual(['order-2']);
    expect(trip.stops.map((stop) => stop.orderId)).toEqual(['order-2']);
    expect(trip.participantIds).toEqual(['buyer-2']);
    expect(trip.empty).toBe(false);
  });
});

describe('seller stats and reviews', () => {
  it('averages stars, counts completed sales and claims, and blocks a second review', () => {
    const sold = recordCompletedSale(recordCompletedSale(emptySellerStats()));
    const claimed = recordClaim(sold);
    const reviewed = recordReview(recordReview(claimed, 5), 4);
    expect(reviewed).toEqual({
      completedSalesCount: 2,
      claimCount: 1,
      reviewCount: 2,
      averageRating: 4.5,
    });
    expect(claimRatePercent(reviewed)).toBe(50);
    expect(claimRatePercent(emptySellerStats())).toBe(0);
    expect(sellerReviewDenial({ orderStatus: 'DELIVERED', alreadyReviewed: false, isBuyer: true })).toBeNull();
    expect(sellerReviewDenial({ orderStatus: 'SETTLED', alreadyReviewed: true, isBuyer: true })).toBe('รีวิวออเดอร์นี้แล้ว');
    expect(sellerReviewDenial({ orderStatus: 'PAID', alreadyReviewed: false, isBuyer: true })).toBe('ให้คะแนนได้หลังได้รับสินค้าแล้ว');
    expect(sellerReviewDenial({ orderStatus: 'DELIVERED', alreadyReviewed: false, isBuyer: false })).toBe('เฉพาะผู้ซื้อของออเดอร์นี้');
  });
});

describe('branch catalog search', () => {
  it('keeps approved items in the selected branch and matches the description', () => {
    const rows = [
      card({ title: 'พัดลม', description: 'ยี่ห้อ A', price: 300, createdAt: '2026-12-02T00:00:00.000Z' }),
      card({ title: 'โคมไฟ', description: 'พัดลมตั้งโต๊ะเก่า', price: 100, createdAt: '2026-12-03T00:00:00.000Z' }),
      card({ title: 'พัดลม', description: 'สาขาอื่น', branchId: 'yala', price: 50 }),
      card({ title: 'พัดลม', description: 'จองแล้ว', status: 'RESERVED', price: 20 }),
    ];
    const found = filterBranchCatalog(rows, {
      branchId: 'hatyai',
      search: 'พัดลม',
      category: 'ทั้งหมด',
      minPrice: 80,
      maxPrice: 400,
      sort: 'price_asc',
    });
    expect(found.map((row) => row.title)).toEqual(['โคมไฟ', 'พัดลม']);
  });
});
