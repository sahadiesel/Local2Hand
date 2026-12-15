export type CatalogSort = 'newest' | 'price_asc' | 'price_desc';

export interface CatalogCard {
  title: string;
  description: string;
  category: string;
  price: number;
  createdAt: string;
  branchId: string | null;
  status: string;
}

export interface CatalogFilterInput {
  branchId: string;
  search: string;
  category: string;
  minPrice: number | null;
  maxPrice: number | null;
  sort: CatalogSort;
}

/** Approved catalog rows for one branch. `ACTIVE` is the approved status. */
export function filterBranchCatalog<T extends CatalogCard>(rows: readonly T[], input: CatalogFilterInput): T[] {
  const needle = input.search.trim().toLowerCase();
  const category = input.category.trim();
  const min = input.minPrice;
  const max = input.maxPrice;
  if (min !== null && max !== null && Number.isFinite(min) && Number.isFinite(max) && min > max) return [];
  const matched = rows.filter((row) => {
    if (row.status !== 'ACTIVE' || row.branchId !== input.branchId) return false;
    if (category && category !== 'ทั้งหมด' && row.category !== category) return false;
    if (min !== null && Number.isFinite(min) && row.price < min) return false;
    if (max !== null && Number.isFinite(max) && row.price > max) return false;
    if (!needle) return true;
    return row.title.toLowerCase().includes(needle) || row.description.toLowerCase().includes(needle);
  });
  const sorted = [...matched];
  sorted.sort((left, right) => {
    if (input.sort === 'price_asc') return left.price - right.price || right.createdAt.localeCompare(left.createdAt);
    if (input.sort === 'price_desc') return right.price - left.price || right.createdAt.localeCompare(left.createdAt);
    return right.createdAt.localeCompare(left.createdAt);
  });
  return sorted;
}
