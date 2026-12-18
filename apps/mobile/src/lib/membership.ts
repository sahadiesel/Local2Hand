import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { requireDb } from '../firebase/client';

let pendingBranchId = '';

export function setPendingBranchId(id: string): void {
  pendingBranchId = id;
}

export function takePendingBranchId(): string {
  const id = pendingBranchId;
  pendingBranchId = '';
  return id;
}

export async function assignHomeBranch(uid: string, branchId: string): Promise<void> {
  if (!branchId) return;
  await updateDoc(doc(requireDb(), 'users', uid), { branchId });
}

/** Creates the member record as waiting for approval, or resubmits a rejected one. */
export async function createMembership(
  uid: string,
  displayName: string,
  roles: Array<'buyer' | 'seller'> = ['buyer'],
): Promise<void> {
  const stored = roles.length > 0 ? roles : ['buyer'];
  const ref = doc(requireDb(), 'users', uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      displayName,
      avatarUrl: null,
      roles: stored,
      rating: 0,
      verificationStatus: 'PENDING',
      verificationReviewedAt: null,
      verificationHistory: [],
      assignedBranchId: null,
      branchId: null,
      createdAt: new Date().toISOString(),
    });
    return;
  }
  const status = snap.get('verificationStatus');
  if (status === 'APPROVED' || status === 'SUSPENDED') return;
  const current = Array.isArray(snap.get('roles')) ? snap.get('roles') as string[] : [];
  const kept = current.filter((role) => role !== 'buyer' && role !== 'seller');
  await updateDoc(ref, {
    displayName,
    roles: [...kept, ...stored],
    verificationStatus: 'PENDING',
  });
}

export async function rememberPhone(uid: string, phone: string): Promise<void> {
  await setDoc(doc(requireDb(), 'users', uid, 'private', 'profile'), {
    phone,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}
