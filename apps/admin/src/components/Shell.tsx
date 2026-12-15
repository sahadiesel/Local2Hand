import type { ReactNode } from 'react';
import { useAdminAuth } from '../auth';
import { useHqBranch } from '../hqBranch';
import { seesHeadquartersMenus } from '../lib/access';

export type AdminPage = 'dashboard' | 'settings' | 'branches' | 'users' | 'products' | 'orders' | 'support' | 'claims' | 'finance' | 'pnl' | 'reconciliation' | 'dispatch' | 'storage';

export function isHeadquartersPage(page: AdminPage): boolean {
  return page === 'settings' || page === 'branches' || page === 'finance' || page === 'pnl' || page === 'reconciliation';
}

const NAV: { id: AdminPage; label: string }[] = [
  { id: 'dashboard', label: 'ภาพรวม' },
  { id: 'settings', label: 'ตั้งค่าระบบ' },
  { id: 'branches', label: 'จัดการสาขา (Branches)' },
  { id: 'users', label: 'ตรวจสอบผู้ใช้' },
  { id: 'products', label: 'ตรวจสอบสินค้า' },
  { id: 'orders', label: 'คำสั่งซื้อและสลิป' },
  { id: 'support', label: 'ข้อความติดต่อจากลูกค้า (Support Tickets)' },
  { id: 'claims', label: 'จัดการเคลมสินค้า' },
  { id: 'finance', label: 'การเงินและคิวโอนคืน' },
  { id: 'pnl', label: 'รายงานสรุปกำไรขาดทุนรายเดือน' },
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
  const { user, profile, signOut, pricing, branchScope } = useAdminAuth();
  const { branches, viewBranchId, setViewBranchId, branchName } = useHqBranch();
  const showHeadquarters = seesHeadquartersMenus(user?.email, profile?.roles);
  const items = NAV.filter((item) => {
    if (item.id === 'pnl') return pricing;
    return showHeadquarters || !isHeadquartersPage(item.id);
  });
  return (
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className="flex flex-col gap-2 bg-pine p-4 text-white md:min-h-screen">
        <div className="px-2 py-3">
          <p className="text-lg font-bold">Local2Hand</p>
          <p className="text-sm text-emerald-100">หลังบ้าน</p>
        </div>
        {items.map((item) => (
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
      <main className="mx-auto w-full max-w-6xl p-4 md:p-8">
        <div className="mb-4 rounded-2xl bg-white px-4 py-3 shadow-sm">
          {pricing ? (
            <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
              ขอบเขตข้อมูล
              <select
                className="rounded-xl border px-3 py-2"
                value={viewBranchId ?? ''}
                onChange={(event) => setViewBranchId(event.target.value || null)}
              >
                <option value="">รวมทุกสาขา (สำนักงานใหญ่)</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </select>
            </label>
          ) : branchScope ? (
            <p className="text-sm font-semibold text-pine">สาขา {branchName(branchScope)} · อ่านอย่างเดียว</p>
          ) : branchScope === '' ? (
            <p className="text-sm font-semibold text-amber-800">บัญชียังไม่ได้ผูกสาขา</p>
          ) : (
            <p className="text-sm text-stone-600">ขอบเขตข้อมูล: ทั้งบริษัท</p>
          )}
        </div>
        {children}
      </main>
    </div>
  );
}
