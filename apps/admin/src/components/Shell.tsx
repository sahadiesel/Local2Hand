import type { ReactNode } from 'react';
import { useAdminAuth } from '../auth';

export type AdminPage = 'dashboard' | 'settings' | 'users' | 'products' | 'orders' | 'claims' | 'finance' | 'reconciliation' | 'dispatch' | 'storage';

const NAV: { id: AdminPage; label: string }[] = [
  { id: 'dashboard', label: 'ภาพรวม' },
  { id: 'settings', label: 'ตั้งค่าระบบ' },
  { id: 'users', label: 'ตรวจสอบผู้ใช้' },
  { id: 'products', label: 'ตรวจสอบสินค้า' },
  { id: 'orders', label: 'คำสั่งซื้อและสลิป' },
  { id: 'claims', label: 'จัดการเคลมสินค้า' },
  { id: 'finance', label: 'การเงินและคิวโอนคืน' },
  { id: 'reconciliation', label: 'กระทบยอด K SHOP & ใบเสร็จ' },
  { id: 'dispatch', label: 'จัดรอบรถ EV' },
  { id: 'storage', label: 'จัดการพื้นที่จัดเก็บ' },
];

export function Shell({
  page,
  onPage,
  children,
}: {
  page: AdminPage;
  onPage: (page: AdminPage) => void;
  children: ReactNode;
}) {
  const { user, profile, signOut } = useAdminAuth();
  return (
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className="flex flex-col gap-2 bg-pine p-4 text-white md:min-h-screen">
        <div className="px-2 py-3">
          <p className="text-lg font-bold">Local2Hand</p>
          <p className="text-sm text-emerald-100">หลังบ้าน</p>
        </div>
        {NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onPage(item.id)}
            className={`rounded-xl px-3 py-2 text-left text-sm font-semibold ${page === item.id ? 'bg-white text-pine' : 'hover:bg-white/10'}`}
          >
            {item.label}
          </button>
        ))}
        <div className="mt-auto px-2 pt-6 text-sm text-emerald-100">
          <p>{profile?.displayName.trim() ? profile.displayName.trim() : user?.email}</p>
          <button type="button" onClick={() => void signOut()} className="mt-2 font-semibold text-white underline">
            ออกจากระบบ
          </button>
        </div>
      </aside>
      <main className="mx-auto w-full max-w-6xl p-4 md:p-8">{children}</main>
    </div>
  );
}
