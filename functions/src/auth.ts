import { getFirestore } from 'firebase-admin/firestore';
import { SUPER_ADMIN_EMAIL, collectionNames } from '@local2hand/shared';

function tokenIsSuperAdmin(token: object | undefined): boolean {
  if (!token) return false;
  if ('admin' in token && token.admin === true) return true;
  return 'email' in token && token.email === SUPER_ADMIN_EMAIL;
}

async function roleList(uid: string): Promise<unknown> {
  const snap = await getFirestore().doc(`${collectionNames.users}/${uid}`).get();
  return snap.get('roles');
}

export async function callerIsAdmin(uid: string, token: object | undefined): Promise<boolean> {
  if (tokenIsSuperAdmin(token)) return true;
  const roles = await roleList(uid);
  return Array.isArray(roles) && (roles.includes('admin') || roles.includes('staff'));
}

/** Photo purge is admin-only. Staff can dispatch a trip and cannot delete media. */
export async function callerIsPurgeAdmin(uid: string, token: object | undefined): Promise<boolean> {
  if (tokenIsSuperAdmin(token)) return true;
  const roles = await roleList(uid);
  return Array.isArray(roles) && roles.includes('admin');
}

/** Assigned-driver callables. An admin may drive a trip during a rehearsal. */
export async function callerCanDrive(uid: string, token: object | undefined): Promise<boolean> {
  if (tokenIsSuperAdmin(token)) return true;
  const roles = await roleList(uid);
  return Array.isArray(roles) && (roles.includes('driver') || roles.includes('admin'));
}
