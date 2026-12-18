import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  applyBranchAssignment,
  branchClaimsPatch,
  businessRulesPath,
  collectionNames,
  hatyaiBranchFromRules,
  normalizeBranchDraft,
  parseBusinessRules,
  planBranchUpsert,
  assignBranchIdentity,
  readBranchNo,
  stampBranchId,
  DEFAULT_BRANCH_ID,
  type Branch,
  type BranchRole,
  type UserRole,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 120 };
const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;
const ROLES: readonly UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin', 'branch_admin'];
const STAMP_COLLECTIONS = [
  collectionNames.users,
  collectionNames.products,
  collectionNames.orders,
  collectionNames.deliveryTrips,
  collectionNames.supportTickets,
] as const;

function requireHq(uid: string | undefined, token: object | undefined): Promise<void> {
  if (!uid) return Promise.reject(new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ'));
  return callerIsPurgeAdmin(uid, token).then((ok) => {
    if (!ok) throw new HttpsError('permission-denied', 'เฉพาะแอดมินสำนักงานใหญ่');
  });
}

function asRecord(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  return data as Record<string, unknown>;
}

function readRoles(value: unknown): UserRole[] {
  if (!Array.isArray(value)) return [];
  return value.filter((role): role is UserRole => typeof role === 'string' && ROLES.includes(role as UserRole));
}

async function mergeClaims(uid: string, roles: readonly UserRole[], assignedBranchId: string | null): Promise<void> {
  const auth = getAuth();
  const record = await auth.getUser(uid);
  const next: Record<string, unknown> = { ...(record.customClaims ?? {}) };
  const patch = branchClaimsPatch(roles, assignedBranchId);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  await auth.setCustomUserClaims(uid, next);
}

export const upsertBranch = onCall(callOptions, async (request) => {
  await requireHq(request.auth?.uid, request.auth?.token);
  const normalized = normalizeBranchDraft(request.data);
  if (!normalized.ok) throw new HttpsError('invalid-argument', normalized.message);
  const db = getFirestore();
  const now = new Date().toISOString();
  const saved = await db.runTransaction(async (tx) => {
    const snap = await tx.get(db.collection(collectionNames.branches));
    const existing = snap.docs.map((item) => ({
      id: item.id,
      isHeadquarters: item.get('isHeadquarters') === true,
      branchNo: readBranchNo(item.get('branchNo')),
    }));
    const identity = assignBranchIdentity(existing, normalized.value);
    if (!identity.ok) throw new HttpsError('failed-precondition', identity.message);
    const plan = planBranchUpsert(existing, { ...normalized.value, id: identity.id });
    if (!plan.ok) throw new HttpsError('failed-precondition', plan.message);
    const current = snap.docs.find((item) => item.id === identity.id);
    const createdAt = typeof current?.get('createdAt') === 'string' ? current.get('createdAt') as string : now;
    const stored: Branch = {
      ...normalized.value,
      id: identity.id,
      branchNo: identity.branchNo,
      createdAt,
      updatedAt: now,
    };
    tx.set(db.collection(collectionNames.branches).doc(identity.id), stored);
    for (const id of plan.demoteIds) {
      const number = identity.demoteNumbers.find((row) => row.id === id);
      tx.update(db.collection(collectionNames.branches).doc(id), {
        isHeadquarters: false,
        ...(number ? { branchNo: number.branchNo } : {}),
        updatedAt: now,
      });
    }
    return { branchId: identity.id, branchNo: identity.branchNo };
  });
  return saved;
});

export const assignUserBranchRole = onCall(callOptions, async (request) => {
  await requireHq(request.auth?.uid, request.auth?.token);
  const data = asRecord(request.data);
  const uid = typeof data.uid === 'string' ? data.uid : '';
  if (!USER_ID.test(uid)) throw new HttpsError('invalid-argument', 'ไม่พบผู้ใช้');
  if (data.role !== 'branch_admin' && data.role !== 'driver') {
    throw new HttpsError('invalid-argument', 'เลือกบทบาทแอดมินสาขาหรือคนขับ');
  }
  const role = data.role as BranchRole;
  const branchId = data.assignedBranchId === null || data.assignedBranchId === ''
    ? null
    : data.assignedBranchId;
  if (branchId !== null && (typeof branchId !== 'string' || !/^[a-z][a-z0-9-]{1,40}$/.test(branchId))) {
    throw new HttpsError('invalid-argument', 'รหัสสาขาไม่ถูกต้อง');
  }
  const db = getFirestore();
  try {
    await getAuth().getUser(uid);
  } catch {
    throw new HttpsError('not-found', 'ไม่พบบัญชีล็อกอินของผู้ใช้นี้');
  }
  if (branchId) {
    const branch = await db.collection(collectionNames.branches).doc(branchId).get();
    if (!branch.exists) throw new HttpsError('not-found', 'ไม่พบสาขานี้');
  }
  const userRef = db.collection(collectionNames.users).doc(uid);
  const next = await db.runTransaction(async (tx) => {
    const user = await tx.get(userRef);
    if (!user.exists) throw new HttpsError('not-found', 'ไม่พบผู้ใช้ในระบบ');
    const currentBranch = typeof user.get('assignedBranchId') === 'string' ? user.get('assignedBranchId') as string : null;
    const assigned = applyBranchAssignment({
      roles: readRoles(user.get('roles')),
      assignedBranchId: currentBranch,
      role,
      branchId,
    });
    tx.update(userRef, {
      roles: assigned.roles,
      assignedBranchId: assigned.assignedBranchId,
    });
    return assigned;
  });
  await mergeClaims(uid, next.roles, next.assignedBranchId);
  return { uid, roles: next.roles, assignedBranchId: next.assignedBranchId };
});

async function stampCollection(db: Firestore, name: string): Promise<number> {
  const snap = await db.collection(name).get();
  const pending = snap.docs.flatMap((item) => {
    const next = stampBranchId(item.get('branchId'));
    return next ? [{ ref: item.ref, branchId: next }] : [];
  });
  let written = 0;
  for (let index = 0; index < pending.length; index += 400) {
    const batch = db.batch();
    const slice = pending.slice(index, index + 400);
    slice.forEach((row) => batch.update(row.ref, { branchId: row.branchId }));
    if (slice.length > 0) await batch.commit();
    written += slice.length;
  }
  return written;
}

export const migrateExistingDataToDefaultBranch = onCall(callOptions, async (request) => {
  await requireHq(request.auth?.uid, request.auth?.token);
  const db = getFirestore();
  const now = new Date().toISOString();
  const rulesSnap = await db.doc(businessRulesPath()).get();
  const rules = parseBusinessRules(rulesSnap.exists ? rulesSnap.data() : undefined);
  const createdBranch = await db.runTransaction(async (tx) => {
    const ref = db.collection(collectionNames.branches).doc(DEFAULT_BRANCH_ID);
    const existing = await tx.get(ref);
    if (existing.exists) return false;
    const headquarters = await tx.get(db.collection(collectionNames.branches).where('isHeadquarters', '==', true).limit(1));
    const draft = hatyaiBranchFromRules(rules, now);
    draft.isHeadquarters = headquarters.empty;
    tx.set(ref, draft);
    return true;
  });
  const updated = {
    users: 0,
    products: 0,
    orders: 0,
    deliveryTrips: 0,
    supportTickets: 0,
  };
  const keys = ['users', 'products', 'orders', 'deliveryTrips', 'supportTickets'] as const;
  for (let index = 0; index < STAMP_COLLECTIONS.length; index += 1) {
    const name = STAMP_COLLECTIONS[index];
    const key = keys[index];
    if (!name || !key) continue;
    updated[key] = await stampCollection(db, name);
  }
  return { branchId: DEFAULT_BRANCH_ID, createdBranch, updated };
});
