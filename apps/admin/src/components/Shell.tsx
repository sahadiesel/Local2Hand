import type { ReactNode } from 'react';
import { useAdminAuth } from '../auth';
import { useHqBranch } from '../hqBranch';
import { seesHeadquartersMenus } from '../lib/access';
import { useMenuCounts } from '../lib/menuBadges';

export type AdminPage = 'dashboard' | 'settings' | 'users' | 'products' | 'orders' | 'support' | 'claims' | 'finance' | 'pnl' | 'reconciliation' | 'dispatch' | 'storage';

export function isHeadquartersPage(page: AdminPage): boolean {
  return page === 'settings' || page === 'finance' || page === 'pnl' || page === 'reconciliation';
}

const NAV: { id: AdminPage; label: string }[] = [
  { id: 'dashboard', label: 'ภาพรวม' },
  { id: 'settings', label: 'ตั้งค่าระบบ' },
  { id: 'users', label: 'สมาชิกและผู้ใช้งาน' },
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
  const { branches, viewBranchId, setViewBranchId, beginNewBranch, branchName } = useHqBranch();
  const counts = useMenuCounts();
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
            className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold ${page === item.id ? 'bg-white text-pine' : 'hover:bg-white/10'}`}
          >
            <span className="min-w-0">{item.label}</span>
            {(counts[item.id] ?? 0) > 0 ? (
              <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-yellow-300 px-1.5 text-xs font-bold text-black">
                {(counts[item.id] ?? 0) > 99 ? '99+' : counts[item.id]}
              </span>
            ) : null}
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
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
                เลือกสาขา
                <select
                  className="rounded-xl border px-3 py-2"
                  value={viewBranchId ?? ''}
                  onChange={(event) => setViewBranchId(event.target.value || null)}
                >
                  <option value="">รวมทุกสาขา</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}{branch.branchNo ? ` ${branch.branchNo}` : ''}{branch.isHeadquarters ? ' (สำนักงานใหญ่)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {page === 'settings' ? (
                <button
                  type="button"
                  onClick={beginNewBranch}
                  className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white"
                >
                  เพิ่มสาขา
                </button>
              ) : null}
            </div>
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
