import type { BusinessRules } from '../config/businessRules';
import { haversineKm } from './geo';
import { SUPER_ADMIN_EMAIL, type UserRole } from '../types/schema';

export const DEFAULT_BRANCH_ID = 'hatyai';
export const DEFAULT_BRANCH_RADIUS_KM = 30;
export const BRANCH_SLUG = /^[a-z][a-z0-9-]{1,40}$/;

export interface BranchHub {
  lat: number;
  lng: number;
  label: string;
}

/** `branches/{branchId}`. The document id matches `id`. */
export interface Branch {
  id: string;
  name: string;
  province: string;
  /** Four digits for a normal branch. Null on the single headquarters. */
  branchNo: string | null;
  isHeadquarters: boolean;
  isActive: boolean;
  hubLocation: BranchHub;
  serviceRadiusKm: number;
  contactPhone: string | null;
  createdAt: string;
  updatedAt: string;
}

export type BranchRole = 'branch_admin' | 'driver';

export interface BranchDraft {
  id: string;
  name: string;
  province: string;
  isHeadquarters: boolean;
  isActive: boolean;
  hubLocation: BranchHub;
  serviceRadiusKm: number;
  contactPhone: string | null;
}

/** What `isHqAdmin()` and `isBranchAdminFor()` read. Claims are the fast path in security rules. */
export interface BranchAccess {
  email?: string | null;
  adminClaim?: boolean;
  branchAdminClaim?: boolean;
  assignedBranchId?: string | null;
  roles?: readonly UserRole[];
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;
}

export function isHqAdmin(access: BranchAccess): boolean {
  if (access.adminClaim === true) return true;
  if (typeof access.email === 'string' && access.email.trim().toLowerCase() === SUPER_ADMIN_EMAIL) return true;
  return Boolean(access.roles?.includes('admin'));
}

/** True only for the branch stored on the `branch_admin` claim. A headquarters admin uses `isHqAdmin()`. */
export function isBranchAdminFor(access: BranchAccess, branchId: string): boolean {
  return access.branchAdminClaim === true
    && typeof access.assignedBranchId === 'string'
    && access.assignedBranchId === branchId;
}

export function normalizeBranchDraft(input: unknown): { ok: true; value: BranchDraft } | { ok: false; message: string } {
  const data = asRecord(input);
  if (!data) return { ok: false, message: 'ข้อมูลสาขาไม่ครบ' };
  const id = typeof data.id === 'string' ? data.id.trim() : '';
  if (id && !BRANCH_SLUG.test(id)) return { ok: false, message: 'รหัสสาขาต้องเป็นภาษาอังกฤษตัวพิมพ์เล็ก เช่น hatyai' };
  const name = text(data.name, 80);
  const province = text(data.province, 80);
  if (!name || !province) return { ok: false, message: 'ใส่ชื่อสาขาและจังหวัด' };
  const hub = asRecord(data.hubLocation);
  const lat = hub?.lat;
  const lng = hub?.lng;
  const label = text(hub?.label, 80);
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, message: 'พิกัด Hub ไม่ถูกต้อง' };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || !label) {
    return { ok: false, message: 'พิกัด Hub ไม่ถูกต้อง' };
  }
  const radius = data.serviceRadiusKm === undefined ? DEFAULT_BRANCH_RADIUS_KM : data.serviceRadiusKm;
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 1 || radius > 500) {
    return { ok: false, message: 'รัศมีต้องอยู่ระหว่าง 1 ถึง 500 กิโลเมตร' };
  }
  if (typeof data.isHeadquarters !== 'boolean' || typeof data.isActive !== 'boolean') {
    return { ok: false, message: 'สถานะสาขาไม่ถูกต้อง' };
  }
  let contactPhone: string | null = null;
  if (data.contactPhone !== undefined && data.contactPhone !== null && data.contactPhone !== '') {
    contactPhone = text(data.contactPhone, 40);
    if (!contactPhone) return { ok: false, message: 'เบอร์ติดต่อสาขายาวเกินไป' };
  }
  return {
    ok: true,
    value: {
      id,
      name,
      province,
      isHeadquarters: data.isHeadquarters,
      isActive: data.isActive,
      hubLocation: { lat, lng, label },
      serviceRadiusKm: radius,
      contactPhone,
    },
  };
}

/**
 * One headquarters at all times.
 * Promoting a branch clears the flag on every other branch.
 * Demoting the last headquarters is rejected.
 */
export function planBranchUpsert(
  existing: readonly Pick<Branch, 'id' | 'isHeadquarters'>[],
  draft: BranchDraft,
): { ok: true; demoteIds: string[] } | { ok: false; message: string } {
  const others = existing.filter((branch) => branch.id !== draft.id);
  const otherHeadquarters = others.some((branch) => branch.isHeadquarters);
  if (!draft.isHeadquarters && !otherHeadquarters) {
    return { ok: false, message: 'ต้องมีสำนักงานใหญ่หนึ่งแห่ง ตั้งสาขาอื่นเป็นสำนักงานใหญ่ก่อน' };
  }
  return {
    ok: true,
    demoteIds: draft.isHeadquarters ? others.filter((branch) => branch.isHeadquarters).map((branch) => branch.id) : [],
  };
}

/** The first Hat Yai row, copied from the live rate card. Later edits are not overwritten. */
export function hatyaiBranchFromRules(rules: BusinessRules, now: string): Branch {
  const phone = rules.platformContact.phone.trim();
  return {
    id: DEFAULT_BRANCH_ID,
    name: 'หาดใหญ่',
    province: 'สงขลา',
    isHeadquarters: true,
    isActive: true,
    hubLocation: {
      lat: rules.hub.lat,
      lng: rules.hub.lng,
      label: rules.hub.label,
    },
    serviceRadiusKm: rules.serviceRadiusKm > 0 ? rules.serviceRadiusKm : DEFAULT_BRANCH_RADIUS_KM,
    contactPhone: phone || null,
    branchNo: null,
    createdAt: now,
    updatedAt: now,
  };
}

export const BRANCH_NO_PATTERN = /^\d{4}$/;

export function readBranchNo(value: unknown): string | null {
  if (typeof value !== 'string' || !BRANCH_NO_PATTERN.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return value;
}

export function formatBranchNo(sequence: number): string | null {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) return null;
  return String(sequence).padStart(4, '0');
}

/** Document id for an automatically numbered branch. Keeps the existing slug rule. */
export function numberedBranchId(branchNo: string): string {
  return `b${branchNo}`;
}

export interface BranchNumberRow {
  id: string;
  branchNo: string | null;
}

export function highestBranchSequence(rows: readonly BranchNumberRow[]): number {
  let max = 0;
  for (const row of rows) {
    const stored = readBranchNo(row.branchNo);
    if (stored) max = Math.max(max, Number(stored));
    const fromId = /^b(\d{4})$/.exec(row.id);
    const embedded = fromId ? readBranchNo(fromId[1]) : null;
    if (embedded) max = Math.max(max, Number(embedded));
  }
  return max;
}

function takeNextBranchNo(used: readonly BranchNumberRow[]): { ok: true; branchNo: string; id: string } | { ok: false; message: string } {
  const branchNo = formatBranchNo(highestBranchSequence(used) + 1);
  if (!branchNo) return { ok: false, message: 'รหัสสาขาเต็มแล้ว' };
  return { ok: true, branchNo, id: numberedBranchId(branchNo) };
}

/**
 * Headquarters keeps a slug and no running number.
 * A normal branch receives the next unused four-digit number.
 * A new normal branch's document id is `b` plus that number.
 */
export function assignBranchIdentity(
  existing: readonly { id: string; isHeadquarters: boolean; branchNo: string | null }[],
  draft: BranchDraft,
): { ok: true; id: string; branchNo: string | null; demoteNumbers: { id: string; branchNo: string }[] } | { ok: false; message: string } {
  const known = draft.id ? existing.find((row) => row.id === draft.id) : undefined;
  const provisionalId = known?.id ?? (draft.id || 'pending-branch');
  const plan = planBranchUpsert(existing, { ...draft, id: provisionalId });
  if (!plan.ok) return plan;

  let used: BranchNumberRow[] = existing.map((row) => ({ id: row.id, branchNo: row.branchNo }));
  let id = provisionalId;
  let branchNo: string | null = null;

  if (draft.isHeadquarters) {
    if (!BRANCH_SLUG.test(draft.id)) {
      return { ok: false, message: 'รหัสสำนักงานใหญ่ต้องเป็นภาษาอังกฤษตัวพิมพ์เล็ก เช่น hatyai' };
    }
    id = draft.id;
    branchNo = null;
  } else if (known) {
    id = known.id;
    branchNo = readBranchNo(known.branchNo) ?? readBranchNo(/^b(\d{4})$/.exec(known.id)?.[1]);
    if (!branchNo) {
      const next = takeNextBranchNo(used);
      if (!next.ok) return next;
      branchNo = next.branchNo;
      used = [...used, { id, branchNo }];
    }
  } else {
    const next = takeNextBranchNo(used);
    if (!next.ok) return next;
    id = next.id;
    branchNo = next.branchNo;
    used = [...used, { id, branchNo }];
  }

  const demoteNumbers: { id: string; branchNo: string }[] = [];
  for (const demoteId of plan.demoteIds) {
    const row = existing.find((item) => item.id === demoteId);
    if (!row || readBranchNo(row.branchNo)) continue;
    const next = takeNextBranchNo(used);
    if (!next.ok) return next;
    demoteNumbers.push({ id: demoteId, branchNo: next.branchNo });
    used = [...used, { id: demoteId, branchNo: next.branchNo }];
  }

  return { ok: true, id, branchNo, demoteNumbers };
}

/** Returns the id to write, or null when the document already has a branch. */
export function stampBranchId(current: unknown, branchId: string = DEFAULT_BRANCH_ID): string | null {
  if (typeof current === 'string' && current.trim()) return null;
  return branchId;
}

export function applyBranchAssignment(input: {
  roles: readonly UserRole[];
  assignedBranchId: string | null;
  role: BranchRole;
  branchId: string | null;
}): { roles: UserRole[]; assignedBranchId: string | null } {
  const kept = input.roles.filter((role) => role !== input.role);
  if (!input.branchId) {
    const stillPosted = kept.includes('branch_admin') || kept.includes('driver');
    return {
      roles: kept,
      assignedBranchId: stillPosted ? input.assignedBranchId : null,
    };
  }
  return {
    roles: [...kept, input.role],
    assignedBranchId: input.branchId,
  };
}

/** Shown when `branches/hatyai` has not been saved yet, so the selector is not empty. */
export function fallbackHeadquartersLocator(rules: BusinessRules): BranchLocator {
  const home = hatyaiBranchFromRules(rules, '1970-01-01T00:00:00.000Z');
  return {
    id: home.id,
    name: rules.hub.label.trim() || home.name,
    isActive: true,
    isHeadquarters: true,
    hubLocation: { lat: home.hubLocation.lat, lng: home.hubLocation.lng },
    serviceRadiusKm: home.serviceRadiusKm,
  };
}

/** Active-branch row used to match a pin. The document id is `id`. */
export interface BranchLocator {
  id: string;
  name: string;
  isActive: boolean;
  isHeadquarters: boolean;
  hubLocation: { lat: number; lng: number };
  serviceRadiusKm: number;
}

export const OUTSIDE_BRANCH_SERVICE_MESSAGE = 'คุณอยู่นอกพื้นที่การให้บริการ';

export function crossBranchOrderMessage(branchName: string): string {
  return `สินค้านี้อยู่ในสาขา ${branchName} ไม่สามารถจัดส่งข้ามสาขาได้`;
}

export function readBranchLocator(id: string, data: unknown): BranchLocator | null {
  const row = asRecord(data);
  if (!row || !BRANCH_SLUG.test(id)) return null;
  const hub = asRecord(row.hubLocation);
  const lat = hub?.lat;
  const lng = hub?.lng;
  const radius = row.serviceRadiusKm;
  const name = text(row.name, 80);
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0 || !name) return null;
  return {
    id,
    name,
    isActive: row.isActive === true,
    isHeadquarters: row.isHeadquarters === true,
    hubLocation: { lat, lng },
    serviceRadiusKm: radius,
  };
}

/**
 * Nearest active branch whose hub radius contains the pin.
 * A tie keeps the headquarters, then the earlier id.
 */
export function resolveBranchForLocation(
  lat: number,
  lng: number,
  branches: readonly BranchLocator[],
): BranchLocator | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  let best: { branch: BranchLocator; km: number } | null = null;
  for (const branch of branches) {
    if (!branch.isActive || branch.serviceRadiusKm <= 0) continue;
    if (!Number.isFinite(branch.hubLocation.lat) || !Number.isFinite(branch.hubLocation.lng)) continue;
    const km = haversineKm({ lat, lng }, branch.hubLocation);
    if (km > branch.serviceRadiusKm) continue;
    if (!best || km < best.km - 1e-9 || (Math.abs(km - best.km) <= 1e-9 && preferBranch(branch, best.branch))) {
      best = { branch, km };
    }
  }
  return best?.branch ?? null;
}

/** Closest active hub, including a pin that sits outside every radius. */
export function nearestBranchHub(
  lat: number,
  lng: number,
  branches: readonly BranchLocator[],
): { branch: BranchLocator; km: number; inside: boolean } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best: { branch: BranchLocator; km: number } | null = null;
  for (const branch of branches) {
    if (!branch.isActive || branch.serviceRadiusKm <= 0) continue;
    const km = haversineKm({ lat, lng }, branch.hubLocation);
    if (!best || km < best.km - 1e-9 || (Math.abs(km - best.km) <= 1e-9 && preferBranch(branch, best.branch))) {
      best = { branch, km };
    }
  }
  if (!best) return null;
  return { branch: best.branch, km: best.km, inside: best.km <= best.branch.serviceRadiusKm };
}

function preferBranch(candidate: BranchLocator, current: BranchLocator): boolean {
  if (candidate.isHeadquarters !== current.isHeadquarters) return candidate.isHeadquarters;
  return candidate.id < current.id;
}

/** Buyer, seller, and product must share one active branch before a quote is stored. */
export function checkoutBranchDecision(input: {
  productBranchId: string | null;
  buyerLat: number;
  buyerLng: number;
  sellerLat: number;
  sellerLng: number;
  branches: readonly BranchLocator[];
}): { ok: true; branchId: string } | { ok: false; message: string } {
  const product = input.branches.find((branch) => branch.id === input.productBranchId) ?? null;
  if (!input.productBranchId || !product) return { ok: false, message: 'สินค้านี้ยังไม่ได้ระบุสาขา' };
  if (!product.isActive) return { ok: false, message: `สาขา${product.name}ปิดให้บริการแล้ว` };
  const buyer = resolveBranchForLocation(input.buyerLat, input.buyerLng, input.branches);
  if (!buyer) return { ok: false, message: OUTSIDE_BRANCH_SERVICE_MESSAGE };
  if (buyer.id !== product.id) return { ok: false, message: crossBranchOrderMessage(product.name) };
  const seller = resolveBranchForLocation(input.sellerLat, input.sellerLng, input.branches);
  if (!seller || seller.id !== product.id) {
    return { ok: false, message: `ผู้ขายอยู่นอกรัศมีสาขา ${product.name}` };
  }
  return { ok: true, branchId: product.id };
}

/** One trip, one branch. A headquarters admin may drive without `assignedBranchId`. */
export function deliveryTripBranchDecision(input: {
  branchId: string;
  orderBranchIds: readonly (string | null)[];
  driverAssignedBranchId: string | null;
  driverIsHqAdmin: boolean;
}): { ok: true } | { ok: false; message: string } {
  if (!BRANCH_SLUG.test(input.branchId)) return { ok: false, message: 'ระบุสาขาของรอบรถ' };
  if (input.orderBranchIds.length === 0) return { ok: false, message: 'เลือกออเดอร์ในสาขานี้' };
  if (input.orderBranchIds.some((id) => id !== input.branchId)) {
    return { ok: false, message: 'จัดรอบรถข้ามสาขาไม่ได้ เลือกออเดอร์ในสาขาเดียวกัน' };
  }
  if (!input.driverIsHqAdmin && input.driverAssignedBranchId !== input.branchId) {
    return { ok: false, message: 'คนขับคนนี้ไม่ได้สังกัดสาขาของรอบรถ' };
  }
  return { ok: true };
}

/** Headquarters admin and staff dispatch every branch. A branch admin dispatches only their own. */
export function canDispatchBranch(input: {
  isHqAdmin: boolean;
  isStaff: boolean;
  isBranchAdmin: boolean;
  assignedBranchId: string | null;
  branchId: string;
}): boolean {
  if (input.isHqAdmin || input.isStaff) return true;
  return input.isBranchAdmin && input.assignedBranchId === input.branchId;
}

/** Headquarters admin, or the branch admin posted to this record. Staff cannot decide claims or tickets. */
export function canModerateBranch(input: {
  isHqAdmin: boolean;
  isBranchAdmin: boolean;
  assignedBranchId: string | null;
  branchId: string | null;
}): boolean {
  if (input.isHqAdmin) return true;
  return input.isBranchAdmin && typeof input.branchId === 'string' && input.assignedBranchId === input.branchId;
}

/** Claims written beside the Firestore role. `null` removes that claim. */
export function branchClaimsPatch(
  roles: readonly UserRole[],
  assignedBranchId: string | null,
): { branch_admin: true | null; driver: true | null; assignedBranchId: string | null } {
  return {
    branch_admin: roles.includes('branch_admin') ? true : null,
    driver: roles.includes('driver') ? true : null,
    assignedBranchId,
  };
}
