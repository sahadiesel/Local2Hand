import { roundThb } from './pricing';

export interface BranchMemberFact {
  branchId: string | null;
  roles: readonly string[];
}

export interface BranchOrderFact {
  branchId: string | null;
  status: string;
  claimStatus: string;
  itemPrice: number;
  commission: number;
  deliveryFee: number;
}

export interface BranchPerformance {
  branchId: string | null;
  buyers: number;
  sellers: number;
  drivers: number;
  branchAdmins: number;
  activeProducts: number;
  successfulOrders: number;
  claimCases: number;
  gmv: number;
  platformRevenue: number;
}

const CLAIM_STATUSES = new Set(['OPEN', 'RESOLVED_REJECTED', 'RESOLVED_DISCOUNT', 'RESOLVED_RETURN']);

/** A completed sale the headquarters report counts toward GMV. */
export function isSuccessfulSale(status: string): boolean {
  return status === 'DELIVERED' || status === 'SETTLED';
}

/** An order that opened a claim, including ones already decided. */
export function isClaimRecord(status: string, claimStatus: string): boolean {
  return status === 'DISPUTED' || CLAIM_STATUSES.has(claimStatus);
}

function blank(branchId: string | null): BranchPerformance {
  return {
    branchId,
    buyers: 0,
    sellers: 0,
    drivers: 0,
    branchAdmins: 0,
    activeProducts: 0,
    successfulOrders: 0,
    claimCases: 0,
    gmv: 0,
    platformRevenue: 0,
  };
}

/**
 * Totals for one branch, or for every branch when `branchId` is null.
 * A member with both buyer and seller roles counts in both columns.
 */
export function scoreBranchScope(
  branchId: string | null,
  users: readonly BranchMemberFact[],
  orders: readonly BranchOrderFact[],
  products: readonly { branchId: string | null; status: string }[] = [],
): BranchPerformance {
  const row = blank(branchId);
  for (const user of users) {
    if (branchId !== null && user.branchId !== branchId) continue;
    if (user.roles.includes('buyer')) row.buyers += 1;
    if (user.roles.includes('seller')) row.sellers += 1;
    if (user.roles.includes('driver')) row.drivers += 1;
    if (user.roles.includes('branch_admin')) row.branchAdmins += 1;
  }
  for (const product of products) {
    if (product.status !== 'ACTIVE') continue;
    if (branchId !== null && product.branchId !== branchId) continue;
    row.activeProducts += 1;
  }
  for (const order of orders) {
    if (branchId !== null && order.branchId !== branchId) continue;
    if (isClaimRecord(order.status, order.claimStatus)) row.claimCases += 1;
    if (!isSuccessfulSale(order.status)) continue;
    row.successfulOrders += 1;
    row.gmv = roundThb(row.gmv + order.itemPrice);
    row.platformRevenue = roundThb(row.platformRevenue + order.commission + order.deliveryFee);
  }
  return row;
}

export interface BranchDirectoryRow {
  id: string;
  name: string;
  isHeadquarters: boolean;
}

export interface BranchComparisonRow extends BranchPerformance {
  branchId: string;
  name: string;
  isHeadquarters: boolean;
}

/** One row per known branch, including a branch that has no activity yet. */
export function compareBranches(
  branches: readonly BranchDirectoryRow[],
  users: readonly BranchMemberFact[],
  orders: readonly BranchOrderFact[],
  products: readonly { branchId: string | null; status: string }[] = [],
): BranchComparisonRow[] {
  return branches.map((branch) => {
    const score = scoreBranchScope(branch.id, users, orders, products);
    return {
      ...score,
      branchId: branch.id,
      name: branch.name,
      isHeadquarters: branch.isHeadquarters,
    };
  });
}

/**
 * Headquarters finance stays at the company ledger.
 * A headquarters admin is allowed even when they also carry `branch_admin`.
 * A branch admin alone is refused. Staff is refused.
 */
export function headquartersFinanceDenial(input: { isHqAdmin: boolean; isBranchAdmin: boolean }): string | null {
  if (input.isHqAdmin) return null;
  if (input.isBranchAdmin) return 'การเงินอยู่ที่สำนักงานใหญ่ แอดมินสาขาทำรายการนี้ไม่ได้';
  return 'เฉพาะแอดมินสำนักงานใหญ่';
}
