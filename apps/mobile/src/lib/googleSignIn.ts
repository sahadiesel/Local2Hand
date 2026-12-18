import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { setPendingDisplayName } from '../auth/AuthContext';
import { requireAuth } from '../firebase/client';

const CHROME_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export { CHROME_AGENT };

export function googleWebClientId(): string {
  return process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';
}

/** Google account page. The redirect stays inside the WebView so the app can read the id token. */
export function googleAuthUrl(webClientId: string, authDomain: string, nonce: string): string {
  const params = new URLSearchParams({
    client_id: webClientId,
    redirect_uri: `https://${authDomain}/__/auth/handler`,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export type GoogleRedirect =
  | { kind: 'pending' }
  | { kind: 'cancel' }
  | { kind: 'token'; idToken: string; name: string }
  | { kind: 'error'; message: string };

export function readGoogleRedirect(url: string, nonce: string): GoogleRedirect {
  const onHandler = url.includes('__/auth/handler');
  if (!onHandler && !url.includes('id_token=')) {
    if (url.includes('disallowed_useragent')) return { kind: 'error', message: googleRedirectError('disallowed_useragent') };
    return { kind: 'pending' };
  }
  const hash = url.includes('#') ? url.slice(url.indexOf('#') + 1) : '';
  const queryStart = url.indexOf('?');
  const query = queryStart >= 0 ? url.slice(queryStart + 1).split('#')[0] : '';
  const params = new URLSearchParams(hash || query);
  const error = params.get('error');
  if (error === 'access_denied') return { kind: 'cancel' };
  if (error) return { kind: 'error', message: googleRedirectError(error) };
  const idToken = params.get('id_token');
  if (!idToken) return { kind: 'pending' };
  const payload = decodeJwtPayload(idToken);
  if (payload.nonce && payload.nonce !== nonce) {
    return { kind: 'error', message: 'รหัสยืนยันจาก Google ไม่ตรงกัน' };
  }
  return { kind: 'token', idToken, name: typeof payload.name === 'string' ? payload.name : '' };
}

export async function signInWithGoogleIdToken(idToken: string, displayName: string): Promise<void> {
  setPendingDisplayName(displayName);
  try {
    await signInWithCredential(requireAuth(), GoogleAuthProvider.credential(idToken));
  } catch (error) {
    setPendingDisplayName('');
    const message = error instanceof Error ? error.message : '';
    if (message.includes('operation-not-allowed') || message.includes('provider is disabled')) {
      throw new Error('ยังไม่ได้เปิดการเข้าสู่ระบบด้วย Google ใน Firebase');
    }
    throw error;
  }
}

function googleRedirectError(code: string): string {
  if (code === 'disallowed_useragent') return 'Google ไม่ให้เปิดหน้านี้ในแอป';
  if (code === 'redirect_uri_mismatch') return 'ที่อยู่กลับของ Google ไม่ตรงกับที่ตั้งไว้';
  return 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ';
}

function decodeJwtPayload(idToken: string): { name?: string; nonce?: string } {
  const part = idToken.split('.')[1] ?? '';
  try {
    return JSON.parse(decodeBase64Url(part)) as { name?: string; nonce?: string };
  } catch {
    return {};
  }
}

function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let bits = '';
  for (const char of padded) {
    if (char === '=') break;
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    bits += index.toString(2).padStart(6, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
}
