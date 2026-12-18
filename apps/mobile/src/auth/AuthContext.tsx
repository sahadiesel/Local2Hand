import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { readPrivateProfile, type PrivateProfileRecord, type UserPublicProfile, type UserRole } from '@local2hand/shared';
import { auth, db } from '../firebase/client';

type AuthValue = {
  ready: boolean;
  registrationHold: boolean;
  user: User | null;
  profile: UserPublicProfile | null;
  privateProfile: PrivateProfileRecord | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

let pendingDisplayName = '';
let authIntent: 'login' | 'register' = 'login';
let loginNotice = '';
let registrationHold = false;
const holdListeners = new Set<(value: boolean) => void>();

/** Used so registration can prefill the name the member, or Google, already provided. */
export function setPendingDisplayName(name: string): void {
  pendingDisplayName = name.trim();
}

export function takePendingDisplayName(): string {
  const name = pendingDisplayName;
  pendingDisplayName = '';
  return name;
}

export function setAuthIntent(intent: 'login' | 'register'): void {
  authIntent = intent;
}

export function getAuthIntent(): 'login' | 'register' {
  return authIntent;
}

export function setLoginNotice(text: string): void {
  loginNotice = text;
}

export function takeLoginNotice(): string {
  const text = loginNotice;
  loginNotice = '';
  return text;
}

export function setRegistrationHold(value: boolean): void {
  registrationHold = value;
  holdListeners.forEach((listener) => listener(value));
}

function denied(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  return code === 'permission-denied';
}

async function loadProfile(uid: string): Promise<{ profile: UserPublicProfile | null; privateProfile: PrivateProfileRecord | null }> {
  if (!db) throw new Error('ยังไม่ได้ตั้งค่า Firebase');
  let userSnap;
  let privateSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    if (!denied(error)) throw error;
    userSnap = null;
  }
  try {
    privateSnap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
  } catch (error) {
    if (!denied(error)) throw error;
    privateSnap = null;
  }
  return {
    profile: userSnap?.exists() ? userSnap.data() as UserPublicProfile : null,
    privateProfile: privateSnap?.exists() ? readPrivateProfile(privateSnap.data()) : null,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(auth === null);
  const [hold, setHold] = useState(registrationHold);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [privateProfile, setPrivateProfile] = useState<PrivateProfileRecord | null>(null);
  const chain = useRef(Promise.resolve());
  const loadGeneration = useRef(0);

  const reload = useCallback((uid: string) => {
    const generation = loadGeneration.current + 1;
    loadGeneration.current = generation;
    const job = chain.current.then(async () => {
      const loaded = await loadProfile(uid);
      if (loadGeneration.current !== generation) return;
      setProfile(loaded.profile);
      setPrivateProfile(loaded.privateProfile);
    });
    chain.current = job.then(() => undefined, () => undefined);
    return job;
  }, []);

  const refresh = useCallback(async () => {
    const uid = auth?.currentUser?.uid;
    if (!uid) return;
    await reload(uid);
  }, [reload]);

  const signOut = useCallback(async () => {
    if (auth) await firebaseSignOut(auth);
  }, []);

  useEffect(() => {
    holdListeners.add(setHold);
    return () => {
      holdListeners.delete(setHold);
    };
  }, []);

  useEffect(() => {
    if (!auth) return undefined;
    return onAuthStateChanged(auth, (next) => {
      setUser(next);
      if (!next) {
        loadGeneration.current += 1;
        setProfile(null);
        setPrivateProfile(null);
        setReady(true);
        return;
      }
      setReady(false);
      reload(next.uid).catch(() => {
        setProfile(null);
        setPrivateProfile(null);
      }).finally(() => setReady(true));
    });
  }, [reload]);

  const value: AuthValue = {
    ready,
    registrationHold: hold,
    user,
    profile,
    privateProfile,
    refresh,
    signOut,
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
