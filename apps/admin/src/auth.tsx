import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  collectionNames,
  type UserPublicProfile,
  type UserRole,
  type VerificationStatus,
} from '@local2hand/shared';
import { auth, db, isFirebaseConfigured } from './firebase';
import { branchScopeId, canEditRates, canEnterAdmin } from './lib/access';

const ROLES: readonly UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin', 'branch_admin'];
const STATUSES: readonly VerificationStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'];

type AdminAuth = {
  ready: boolean;
  configured: boolean;
  user: User | null;
  profile: UserPublicProfile | null;
  allowed: boolean;
  pricing: boolean;
  /** Null is company-wide. A branch id locks lists to that branch. */
  branchScope: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AdminAuth | null>(null);

function readProfile(data: Record<string, unknown>): UserPublicProfile {
  const roles = Array.isArray(data.roles)
    ? data.roles.filter((role): role is UserRole => typeof role === 'string' && ROLES.includes(role as UserRole))
    : [];
  const status = data.verificationStatus;
  const history = Array.isArray(data.verificationHistory)
    ? data.verificationHistory.filter((entry): entry is { status: VerificationStatus; at: string; reason: string | null } => {
      if (!entry || typeof entry !== 'object') return false;
      const row = entry as { status?: unknown; at?: unknown; reason?: unknown };
      return typeof row.status === 'string'
        && STATUSES.includes(row.status as VerificationStatus)
        && typeof row.at === 'string'
        && (row.reason === null || typeof row.reason === 'string');
    }).map((entry) => ({
      status: entry.status as VerificationStatus,
      at: entry.at as string,
      reason: typeof entry.reason === 'string' ? entry.reason : null,
    }))
    : [];
  return {
    displayName: typeof data.displayName === 'string' ? data.displayName : '',
    avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : null,
    roles,
    rating: typeof data.rating === 'number' ? data.rating : 0,
    verificationStatus: typeof status === 'string' && STATUSES.includes(status as VerificationStatus)
      ? (status as VerificationStatus)
      : null,
    verificationReviewedAt: typeof data.verificationReviewedAt === 'string' ? data.verificationReviewedAt : null,
    verificationHistory: history,
    assignedBranchId: typeof data.assignedBranchId === 'string' ? data.assignedBranchId : null,
    branchId: typeof data.branchId === 'string' ? data.branchId : null,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  };
}

async function loadProfile(uid: string): Promise<UserPublicProfile | null> {
  if (!db) return null;
  const snap = await getDoc(doc(db, collectionNames.users, uid));
  if (!snap.exists()) return null;
  return readProfile(snap.data());
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isFirebaseConfigured();
  const [ready, setReady] = useState(!configured);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);

  useEffect(() => {
    if (!auth) return undefined;
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      if (!next) {
        setProfile(null);
        setReady(true);
        return;
      }
      loadProfile(next.uid)
        .then(setProfile)
        .finally(() => setReady(true));
    });
  }, []);

  const value = useMemo<AdminAuth>(() => ({
    ready,
    configured,
    user,
    profile,
    allowed: user ? canEnterAdmin(user.email, profile?.roles) : false,
    pricing: user ? canEditRates(user.email, profile?.roles) : false,
    branchScope: user ? branchScopeId(user.email, profile?.roles, profile?.assignedBranchId) : null,
    async signIn(email: string, password: string) {
      if (!auth) throw new Error('ยังไม่ได้ตั้งค่า Firebase ใน apps/admin/.env');
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const nextProfile = await loadProfile(credential.user.uid);
      if (!canEnterAdmin(credential.user.email, nextProfile?.roles)) {
        await firebaseSignOut(auth);
        throw new Error('บัญชีนี้ไม่มีสิทธิ์แอดมิน พนักงาน หรือแอดมินสาขา');
      }
      setProfile(nextProfile);
    },
    async signOut() {
      if (auth) await firebaseSignOut(auth);
    },
  }), [configured, profile, ready, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAdminAuth(): AdminAuth {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAdminAuth must be used inside AuthProvider');
  return value;
}
