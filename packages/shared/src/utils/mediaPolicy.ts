/** Byte caps and photo counts from ARCHITECTURE.md. Slips stay at 1 MB. */
export const MEDIA_MAX_EDGE_PX = 1280;
export const STANDARD_IMAGE_MAX_BYTES = 500 * 1024;
export const SLIP_IMAGE_MAX_BYTES = 1024 * 1024;
export const PRODUCT_PHOTO_MIN = 2;
export const PRODUCT_PHOTO_MAX = 5;
export const PICKUP_PROOF_MIN = 2;
export const PICKUP_PROOF_MAX = 3;
export const DROPOFF_PROOF_MIN = 1;
export const DROPOFF_PROOF_MAX = 2;
export const KYC_IMAGES_PER_DOCUMENT = 1;
export const DEFAULT_MEDIA_RETENTION_DAYS = 30;
export const MS_PER_DAY = 86_400_000;

const PROTECTED_PREFIXES = [
  'order_slips/',
  'kyc_docs/',
  'payout_slips/',
  'refund_slips/',
  'support_attachments/',
  'login_banner/',
] as const;
const PURGE_PREFIXES = ['products/', 'trip_proofs/'] as const;

export function countInRange(count: number, min: number, max: number): boolean {
  return Number.isInteger(count) && count >= min && count <= max;
}

export function normalizeObjectPath(path: string): string {
  return path.replace(/^\/+/, '');
}

export function isProtectedMediaPath(path: string): boolean {
  const normalized = normalizeObjectPath(path);
  return PROTECTED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function isPurgeableMediaPath(path: string): boolean {
  const normalized = normalizeObjectPath(path);
  if (normalized.includes('..') || normalized.includes('\\')) return false;
  if (isProtectedMediaPath(normalized)) return false;
  return PURGE_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/** Firebase download URLs store the object path after `/o/`. */
export function storagePathFromDownloadUrl(url: string): string | null {
  if (!url.startsWith('https://')) return null;
  const marker = '/o/';
  const index = url.indexOf(marker);
  if (index < 0) return null;
  const encoded = (url.slice(index + marker.length).split('?')[0] ?? '').split('#')[0] ?? '';
  if (!encoded) return null;
  try {
    const path = decodeURIComponent(encoded);
    if (!path || path.includes('..') || path.includes('\\') || path.startsWith('/')) return null;
    return path;
  } catch {
    return null;
  }
}

export function retentionDaysAllowed(days: number, testMode: boolean): boolean {
  if (!Number.isInteger(days) || days < 0 || days > 3650) return false;
  if (!testMode && days < DEFAULT_MEDIA_RETENTION_DAYS) return false;
  return true;
}

export function isOlderThan(anchorMs: number, nowMs: number, retentionDays: number): boolean {
  return Number.isFinite(anchorMs) && Number.isFinite(nowMs) && anchorMs <= nowMs - retentionDays * MS_PER_DAY;
}

export function proofUrlsAccepted(urls: readonly string[], prefix: string, min: number, max: number): boolean {
  if (!countInRange(urls.length, min, max)) return false;
  const paths = urls.map(storagePathFromDownloadUrl);
  if (paths.some((path) => path === null)) return false;
  const unique = new Set(paths);
  if (unique.size !== paths.length) return false;
  return paths.every((path) => {
    const value = path ?? '';
    return value.startsWith(prefix) && isPurgeableMediaPath(value) && !isProtectedMediaPath(value);
  });
}

/**
 * Paths the purge job is allowed to delete.
 * Throws when a slip, a KYC file, or any other prefix is included.
 */
export function pathsSafeToDelete(paths: readonly string[]): string[] {
  if (paths.some((path) => isProtectedMediaPath(path) || !isPurgeableMediaPath(path))) {
    throw new Error('refusing to delete a payment slip, a payout slip, a refund slip, a KYC document, claim evidence, a support attachment, a login banner, or an unknown object');
  }
  return [...paths];
}

export function productOutcomeAllowsPurge(productStatus: string, orderStatus: string | null): boolean {
  if (productStatus === 'ACTIVE' || productStatus === 'RESERVED' || productStatus === 'PENDING_APPROVAL') return false;
  if (productStatus === 'REJECTED' || productStatus === 'REMOVED') return true;
  if (productStatus !== 'SOLD') return false;
  return orderStatus === 'DELIVERED'
    || orderStatus === 'SETTLED'
    || orderStatus === 'PICKUP_REJECTED'
    || orderStatus === 'CANCELLED';
}

export function productPurgeAnchorMs(input: {
  productStatus: string;
  productUpdatedAtMs: number | null;
  orderStatus: string | null;
  deliveredAtMs: number | null;
  orderUpdatedAtMs: number | null;
}): number | null {
  if (input.productStatus === 'REJECTED' || input.productStatus === 'REMOVED') return input.productUpdatedAtMs;
  if (input.orderStatus === 'DELIVERED') return input.deliveredAtMs ?? input.orderUpdatedAtMs;
  if (input.orderStatus === 'SETTLED' || input.orderStatus === 'PICKUP_REJECTED' || input.orderStatus === 'CANCELLED') {
    return input.orderUpdatedAtMs ?? input.productUpdatedAtMs;
  }
  return null;
}

export function tripOutcomeAllowsPurge(tripStatus: string): boolean {
  return tripStatus === 'COMPLETED' || tripStatus === 'CANCELLED';
}

function urlsToPurgePaths(urls: readonly string[]): string[] | null {
  if (urls.length === 0) return null;
  const paths: string[] = [];
  for (const url of urls) {
    const path = storagePathFromDownloadUrl(url);
    if (!path || !isPurgeableMediaPath(path) || isProtectedMediaPath(path)) return null;
    paths.push(path);
  }
  return paths;
}

export function productPurgePaths(input: {
  productStatus: string;
  orderStatus: string | null;
  imagesPurgedAt: string | null;
  photoUrls: readonly string[];
  anchorMs: number | null;
  nowMs: number;
  retentionDays: number;
}): string[] | null {
  if (input.imagesPurgedAt) return null;
  if (!productOutcomeAllowsPurge(input.productStatus, input.orderStatus)) return null;
  if (input.anchorMs === null || !isOlderThan(input.anchorMs, input.nowMs, input.retentionDays)) return null;
  return urlsToPurgePaths(input.photoUrls);
}

export function tripPurgePaths(input: {
  tripStatus: string;
  imagesPurgedAt: string | null;
  proofUrls: readonly string[];
  anchorMs: number | null;
  nowMs: number;
  retentionDays: number;
}): string[] | null {
  if (input.imagesPurgedAt) return null;
  if (!tripOutcomeAllowsPurge(input.tripStatus)) return null;
  if (input.anchorMs === null || !isOlderThan(input.anchorMs, input.nowMs, input.retentionDays)) return null;
  return urlsToPurgePaths(input.proofUrls);
}
