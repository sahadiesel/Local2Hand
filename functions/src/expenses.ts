import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  collectionNames,
  headquartersFinanceDenial,
  HQ_COST_BRANCH_ID,
  readMonthlyExpenseDraft,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };
const ID = /^[A-Za-z0-9_-]{1,128}$/;

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

async function requireFinanceAdmin(uid: string, token: object | undefined): Promise<void> {
  const isHqAdmin = await callerIsPurgeAdmin(uid, token);
  const snap = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const roles = snap.get('roles');
  const denial = headquartersFinanceDenial({
    isHqAdmin,
    isBranchAdmin: Array.isArray(roles) && roles.includes('branch_admin'),
  });
  if (denial) throw new HttpsError('permission-denied', denial);
}

function asRecord(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  return data as Record<string, unknown>;
}

export const createMonthlyExpense = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const input = asRecord(request.data);
  const parsed = readMonthlyExpenseDraft({
    month: input.month,
    branchId: input.branchId,
    category: input.category,
    title: input.title,
    amount: input.amount,
    note: input.note,
  });
  if (!parsed.ok) throw new HttpsError('invalid-argument', parsed.message);
  const db = getFirestore();
  if (parsed.draft.branchId !== HQ_COST_BRANCH_ID) {
    const branch = await db.collection(collectionNames.branches).doc(parsed.draft.branchId).get();
    if (!branch.exists) throw new HttpsError('not-found', 'ไม่พบสาขานี้');
  }
  const ref = db.collection(collectionNames.monthlyExpenses).doc();
  await ref.set({
    ...parsed.draft,
    createdBy: uid,
    createdAt: new Date().toISOString(),
  });
  return { expenseId: ref.id };
});

export const deleteMonthlyExpense = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  await requireFinanceAdmin(uid, request.auth?.token);
  const input = asRecord(request.data);
  if (typeof input.expenseId !== 'string' || !ID.test(input.expenseId)) {
    throw new HttpsError('invalid-argument', 'ไม่พบรายการต้นทุน');
  }
  const ref = getFirestore().collection(collectionNames.monthlyExpenses).doc(input.expenseId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบรายการต้นทุน');
  await ref.delete();
  return { expenseId: input.expenseId };
});
