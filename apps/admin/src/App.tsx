import { useState } from 'react';
import { useAdminAuth } from './auth';
import { HqBranchProvider } from './hqBranch';
import { seesHeadquartersMenus } from './lib/access';
import { isHeadquartersPage, Shell, type AdminPage } from './components/Shell';
import { BranchesPage } from './pages/BranchesPage';
import { ClaimsPage } from './pages/ClaimsPage';
import { FinancePage } from './pages/FinancePage';
import { ProfitAndLossPage } from './pages/ProfitAndLossPage';
import { ReconciliationPage } from './pages/ReconciliationPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { DispatchPage } from './pages/DispatchPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductsPage } from './pages/ProductsPage';
import { StoragePage } from './pages/StoragePage';
import { SettingsPage } from './pages/SettingsPage';
import { SupportTicketsPage } from './pages/SupportTicketsPage';
import { UsersPage } from './pages/UsersPage';

export function App() {
  const { ready, user, allowed, profile, pricing } = useAdminAuth();
  const [page, setPage] = useState<AdminPage>('dashboard');
  const showHeadquarters = seesHeadquartersMenus(user?.email, profile?.roles);
  const shown: AdminPage = (!showHeadquarters && isHeadquartersPage(page)) || (page === 'pnl' && !pricing)
    ? 'dashboard'
    : page;

  if (!ready) return <p className="p-8">กำลังตรวจสอบสิทธิ์…</p>;
  if (!user || !allowed) return <LoginPage />;

  return (
    <HqBranchProvider>
    <Shell page={shown} onPage={setPage}>
      {shown === 'dashboard' ? <DashboardPage /> : null}
      {shown === 'settings' ? <SettingsPage /> : null}
      {shown === 'branches' ? <BranchesPage /> : null}
      {shown === 'users' ? <UsersPage /> : null}
      {shown === 'products' ? <ProductsPage /> : null}
      {shown === 'orders' ? <OrdersPage /> : null}
      {shown === 'support' ? <SupportTicketsPage /> : null}
      {shown === 'claims' ? <ClaimsPage /> : null}
      {shown === 'finance' ? <FinancePage /> : null}
      {shown === 'pnl' ? <ProfitAndLossPage /> : null}
      {shown === 'reconciliation' ? <ReconciliationPage /> : null}
      {shown === 'dispatch' ? <DispatchPage /> : null}
      {shown === 'storage' ? <StoragePage /> : null}
    </Shell>
    </HqBranchProvider>
  );
}
