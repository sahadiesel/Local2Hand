import { useState } from 'react';
import { useAdminAuth } from './auth';
import { Shell, type AdminPage } from './components/Shell';
import { ClaimsPage } from './pages/ClaimsPage';
import { FinancePage } from './pages/FinancePage';
import { ReconciliationPage } from './pages/ReconciliationPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { DispatchPage } from './pages/DispatchPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductsPage } from './pages/ProductsPage';
import { StoragePage } from './pages/StoragePage';
import { SettingsPage } from './pages/SettingsPage';
import { UsersPage } from './pages/UsersPage';

export function App() {
  const { ready, user, allowed } = useAdminAuth();
  const [page, setPage] = useState<AdminPage>('dashboard');

  if (!ready) return <p className="p-8">กำลังตรวจสอบสิทธิ์…</p>;
  if (!user || !allowed) return <LoginPage />;

  return (
    <Shell page={page} onPage={setPage}>
      {page === 'dashboard' ? <DashboardPage /> : null}
      {page === 'settings' ? <SettingsPage /> : null}
      {page === 'users' ? <UsersPage /> : null}
      {page === 'products' ? <ProductsPage /> : null}
      {page === 'orders' ? <OrdersPage /> : null}
      {page === 'claims' ? <ClaimsPage /> : null}
      {page === 'finance' ? <FinancePage /> : null}
      {page === 'reconciliation' ? <ReconciliationPage /> : null}
      {page === 'dispatch' ? <DispatchPage /> : null}
      {page === 'storage' ? <StoragePage /> : null}
    </Shell>
  );
}
