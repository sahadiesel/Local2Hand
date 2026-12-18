import { useState, type FormEvent } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useAdminAuth } from '../auth';
import { auth } from '../firebase';

export function LoginPage() {
  const { configured, signIn } = useAdminAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await signIn(email, password);
    } catch (cause) {
      setError(authMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    const target = email.trim();
    if (!target) {
      setNotice('');
      setError('ใส่อีเมลในช่องด้านบนก่อน แล้วกด Forgot Password ?');
      return;
    }
    if (!auth) {
      setError('ยังไม่ได้ตั้งค่า Firebase');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await sendPasswordResetEmail(auth, target);
      setNotice('ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมลแล้ว เปิดกล่องจดหมายแล้วตั้งรหัสใหม่ก่อนกลับมาเข้าสู่ระบบ');
    } catch (cause) {
      setError(authMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <h1 className="text-2xl font-bold">ยังไม่ได้ตั้งค่า Firebase</h1>
        <p className="mt-3 leading-7 text-stone-700">
          คัดลอก <code>apps/admin/.env.example</code> เป็น <code>apps/admin/.env</code> แล้วใส่
          API key, sender id และ app id ของโปรเจกต์ local2hand-131269 จากนั้นรีสตาร์ท Vite
        </p>
      </div>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <h1 className="text-3xl font-bold text-pine">Local2Hand</h1>
      <p className="mt-1 text-stone-600">เข้าสู่ระบบหลังบ้านด้วยอีเมลและรหัสผ่าน</p>
      <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <label className="block text-sm font-semibold">
          อีเมล
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 w-full rounded-xl border border-emerald-100 px-3 py-2"
            required
          />
        </label>
        <label className="block text-sm font-semibold">
          รหัสผ่าน
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-xl border border-emerald-100 px-3 py-2"
            required
          />
        </label>
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
        {notice ? <p className="text-sm text-emerald-800">{notice}</p> : null}
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-pine py-3 font-bold text-white disabled:opacity-60">
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </button>
        <div className="flex justify-end">
          <button type="button" disabled={busy} onClick={() => void resetPassword()} className="text-sm font-semibold text-sky-700 disabled:opacity-60">
            Forgot Password ?
          </button>
        </div>
      </form>
    </main>
  );
}

function authCode(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string') return cause.code;
  return '';
}

function authMessage(cause: unknown): string {
  const code = authCode(cause);
  if (code === 'auth/too-many-requests') return 'ลองหลายครั้งเกินไป ระบบล็อกชั่วคราว รอประมาณ 15 นาที หรือกด Forgot Password ? เพื่อตั้งรหัสใหม่';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-login-credentials') {
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  }
  if (code === 'auth/invalid-email') return 'อีเมลไม่ถูกต้อง';
  if (code === 'auth/network-request-failed') return 'เชื่อมต่อไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่';
  if (cause instanceof Error && cause.message && !cause.message.startsWith('Firebase:')) return cause.message;
  return 'เข้าสู่ระบบไม่สำเร็จ';
}
