import { useState, type FormEvent } from 'react';
import { useAdminAuth } from '../auth';

export function LoginPage() {
  const { configured, signIn } = useAdminAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(email, password);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'เข้าสู่ระบบไม่สำเร็จ');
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
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-pine py-3 font-bold text-white disabled:opacity-60">
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
        </button>
      </form>
    </main>
  );
}
