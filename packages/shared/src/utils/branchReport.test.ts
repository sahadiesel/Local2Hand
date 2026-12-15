import { describe, expect, it } from 'vitest';
import { ledgerCsv, payoutReceiptDrafts, type ReceiptIssuerSnapshot } from './payoutPolicy';
import { compareBranches, headquartersFinanceDenial, scoreBranchScope } from './branchReport';

const issuer: ReceiptIssuerSnapshot = {
  name: 'Local2Hand',
  address: 'หาดใหญ่',
  phone: '0812345678',
  taxId: '0000000000000',
  footerNote: '',
};

describe('branch comparison', () => {
  it('scores each branch and leaves an empty branch at zero', () => {
    const table = compareBranches(
      [
        { id: 'hatyai', name: 'หาดใหญ่', isHeadquarters: true },
        { id: 'yala', name: 'ยะลา', isHeadquarters: false },
      ],
      [
        { branchId: 'hatyai', roles: ['buyer', 'seller'] },
        { branchId: 'hatyai', roles: ['buyer'] },
        { branchId: 'yala', roles: ['seller', 'driver'] },
        { branchId: 'hatyai', roles: ['branch_admin'] },
      ],
      [
        { branchId: 'hatyai', status: 'SETTLED', claimStatus: 'NONE', itemPrice: 1000, commission: 100, deliveryFee: 40 },
        { branchId: 'hatyai', status: 'DELIVERED', claimStatus: 'RESOLVED_DISCOUNT', itemPrice: 500, commission: 50, deliveryFee: 20 },
        { branchId: 'hatyai', status: 'DISPUTED', claimStatus: 'OPEN', itemPrice: 200, commission: 20, deliveryFee: 10 },
        { branchId: 'yala', status: 'PAID', claimStatus: 'NONE', itemPrice: 800, commission: 80, deliveryFee: 30 },
      ],
      [
        { branchId: 'hatyai', status: 'ACTIVE' },
        { branchId: 'hatyai', status: 'SOLD' },
        { branchId: 'yala', status: 'ACTIVE' },
      ],
    );
    const hatyai = table.find((row) => row.branchId === 'hatyai');
    const yala = table.find((row) => row.branchId === 'yala');
    expect(hatyai).toMatchObject({
      name: 'หาดใหญ่',
      isHeadquarters: true,
      buyers: 2,
      sellers: 1,
      branchAdmins: 1,
      activeProducts: 1,
      successfulOrders: 2,
      claimCases: 2,
      gmv: 1500,
      platformRevenue: 210,
    });
    expect(yala).toMatchObject({
      name: 'ยะลา',
      buyers: 0,
      sellers: 1,
      drivers: 1,
      activeProducts: 1,
      successfulOrders: 0,
      claimCases: 0,
      gmv: 0,
      platformRevenue: 0,
    });
    const all = scoreBranchScope(null, [
      { branchId: 'hatyai', roles: ['buyer'] },
      { branchId: null, roles: ['seller'] },
    ], [
      { branchId: 'hatyai', status: 'SETTLED', claimStatus: 'NONE', itemPrice: 100, commission: 10, deliveryFee: 5 },
    ]);
    expect(all.buyers).toBe(1);
    expect(all.sellers).toBe(1);
    expect(all.gmv).toBe(100);
    expect(all.platformRevenue).toBe(15);
  });
});

describe('headquarters finance gate', () => {
  it('refuses a branch admin and still allows a headquarters admin who also holds that role', () => {
    expect(headquartersFinanceDenial({ isHqAdmin: false, isBranchAdmin: true })).toBe('การเงินอยู่ที่สำนักงานใหญ่ แอดมินสาขาทำรายการนี้ไม่ได้');
    expect(headquartersFinanceDenial({ isHqAdmin: true, isBranchAdmin: true })).toBeNull();
    expect(headquartersFinanceDenial({ isHqAdmin: false, isBranchAdmin: false })).toBe('เฉพาะแอดมินสำนักงานใหญ่');
  });
});

describe('branch tag on receipts and the ledger csv', () => {
  it('copies the order branch onto payout receipts and the monthly csv', () => {
    const drafts = payoutReceiptDrafts({
      orderId: 'order-1',
      buyerId: 'buyer',
      sellerId: 'seller',
      branchId: 'yala',
      status: 'DELIVERED',
      claimStatus: 'NONE',
      itemPrice: 1000,
      commission: 100,
      deliveryFee: 20,
      totalBuyerPay: 1020,
      sellerNet: 900,
      adjustedCommissionFee: null,
      adjustedSellerNetPayout: null,
      buyerRefundAmount: null,
      returnDeliveryFee: null,
      returnFeeStatus: 'NONE',
      payoutEligibleAt: '2026-12-01T00:00:00.000Z',
      payoutBatchId: null,
      settledAt: null,
      refundedAt: null,
    }, issuer);
    expect(drafts.every((draft) => draft.branchId === 'yala')).toBe(true);
    const csv = ledgerCsv([{
      createdAt: '2026-12-13T00:00:00.000Z',
      orderId: 'order-1',
      branchId: 'yala',
      branchName: 'ยะลา',
      type: 'COMPANY_REVENUE',
      amount: 120,
      status: 'PENDING',
      buyerId: 'buyer',
      sellerId: 'seller',
      transRef: 'TX-1',
    }]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.includes('สาขา')).toBe(true);
    expect(csv.includes('ยะลา')).toBe(true);
  });
});
