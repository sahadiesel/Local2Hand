import {
  EmailAuthProvider,
  linkWithCredential,
  signInWithEmailAndPassword,
  updatePassword,
  type User,
} from 'firebase/auth';
import { phoneMemberEmail } from '@local2hand/shared';
import { requireAuth } from '../firebase/client';

export function phoneHasPassword(user: User): boolean {
  return user.providerData.some((item) => item.providerId === 'password');
}

export async function signInWithPhonePassword(phoneE164: string, password: string): Promise<void> {
  const email = phoneMemberEmail(phoneE164);
  if (!email) throw new Error('เบอร์โทรไม่ถูกต้อง');
  await signInWithEmailAndPassword(requireAuth(), email, password);
}

/** Adds a password to a phone account, or replaces the password after a fresh OTP sign-in. */
export async function attachPhonePassword(user: User, phoneE164: string, password: string): Promise<void> {
  const email = phoneMemberEmail(phoneE164);
  if (!email) throw new Error('เบอร์โทรไม่ถูกต้อง');
  if (phoneHasPassword(user)) {
    await updatePassword(user, password);
    return;
  }
  await linkWithCredential(user, EmailAuthProvider.credential(email, password));
}
