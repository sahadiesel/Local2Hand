import AsyncStorage from '@react-native-async-storage/async-storage';
import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getFunctions, type Functions } from 'firebase/functions';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import type { Auth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'local2hand-131269.firebaseapp.com',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? 'local2hand-131269.firebasestorage.app',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
};

export function isFirebaseConfigured(): boolean {
  return Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);
}

export function getFirebaseConfig(): Record<string, string> {
  return firebaseConfig;
}

function createApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) return null;
  return getApps()[0] ?? initializeApp(firebaseConfig);
}

export const firebaseApp = createApp();

function createAuth(app: FirebaseApp): Auth {
  try {
    const factory = (FirebaseAuth as unknown as {
      getReactNativePersistence?: (storage: typeof AsyncStorage) => FirebaseAuth.Persistence;
    }).getReactNativePersistence;
    if (!factory) return FirebaseAuth.getAuth(app);
    return FirebaseAuth.initializeAuth(app, { persistence: factory(AsyncStorage) });
  } catch {
    return FirebaseAuth.getAuth(app);
  }
}

export const auth = firebaseApp ? createAuth(firebaseApp) : null;
export const db: Firestore | null = firebaseApp ? getFirestore(firebaseApp) : null;
export const storage: FirebaseStorage | null = firebaseApp ? getStorage(firebaseApp) : null;
export const functions: Functions | null = firebaseApp ? getFunctions(firebaseApp, 'asia-southeast1') : null;

export function requireDb(): Firestore {
  if (!db) throw new Error('ยังไม่ได้ตั้งค่า Firebase ใน apps/mobile/.env');
  return db;
}

export function requireAuth(): Auth {
  if (!auth) throw new Error('ยังไม่ได้ตั้งค่า Firebase ใน apps/mobile/.env');
  return auth;
}

export function callableMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message.replace(/^\[.*?\]\s*/, '') || 'ทำรายการไม่สำเร็จ';
  }
  return 'ทำรายการไม่สำเร็จ';
}
