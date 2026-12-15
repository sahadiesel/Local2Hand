import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { readPrivateProfile, type PrivateProfileRecord, type UserPublicProfile, type UserRole } from '@local2hand/shared';
import { auth, db } from '../firebase/client';

type AuthValue = {
  ready: boolean;
  user: User | null;
  profile: UserPublicProfile | null;
  privateProfile: PrivateProfileRecord | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

let pendingDisplayName = '';

/** Used by email sign-up so the first `users/{uid}` write keeps the name the member typed. */
export function setPendingDisplayName(name: string): void {
  pendingDisplayName = name.trim();
}

function takePendingDisplayName(): string {
  const name = pendingDisplayName;
  pendingDisplayName = '';
  return name;
}

async function loadProfile(uid: string): Promise<{ profile: UserPublicProfile; privateProfile: PrivateProfileRecord | null }> {
  if (!db) throw new Error('ยังไม่ได้ตั้งค่า Firebase');
  const userRef = doc(db, 'users', uid);
  const userSnap = await getDoc(userRef);
  let profile: UserPublicProfile;
  const chosenName = takePendingDisplayName();
  if (!userSnap.exists()) {
    profile = {
      displayName: chosenName,
      avatarUrl: null,
      roles: ['buyer'],
      rating: 0,
      verificationStatus: null,
      verificationReviewedAt: null,
      verificationHistory: [],
      assignedBranchId: null,
      branchId: null,
      createdAt: new Date().toISOString(),
    };
    await setDoc(userRef, profile);
  } else {
    profile = userSnap.data() as UserPublicProfile;
  }
  const privateSnap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
  return {
    profile,
    privateProfile: privateSnap.exists() ? readPrivateProfile(privateSnap.data()) : null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(auth === null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [privateProfile, setPrivateProfile] = useState<PrivateProfileRecord | null>(null);

  const refresh = useCallback(async () => {
    if (!user) return;
    const next = await loadProfile(user.uid);
    setProfile(next.profile);
    setPrivateProfile(next.privateProfile);
  }, [user]);

  useEffect(() => {
    if (!auth) return undefined;
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      if (!next) {
        setProfile(null);
        setPrivateProfile(null);
        setReady(true);
        return;
      }
      loadProfile(next.uid)
        .then((loaded) => {
          setProfile(loaded.profile);
          setPrivateProfile(loaded.privateProfile);
        })
        .finally(() => setReady(true));
    });
  }, []);

  const value: AuthValue = {
    ready,
    user,
    profile,
    privateProfile,
    refresh,
    signOut: async () => {
      if (auth) await firebaseSignOut(auth);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

export function hasRole(roles: UserRole[] | undefined, role: UserRole): boolean {
  return Boolean(roles?.includes(role));
}
