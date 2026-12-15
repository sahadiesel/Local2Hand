import { useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import {
  BUSINESS_RULES_DOC_ID,
  businessRules as fallbackRules,
  collectionNames,
  compareBranches,
  parseBusinessRules,
  scoreBranchScope,
  type BranchComparisonRow,
  type BranchPerformance,
  type BusinessRules,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db } from '../firebase';
import { useHqBranch, useOperationalBranch } from '../hqBranch';
import { baht } from '../lib/labels';

const EMPTY: BranchPerformance = {
  branchId: null,
  buyers: 0,
  sellers: 0,
  drivers: 0,
  branchAdmins: 0,
  activeProducts: 0,
  successfulOrders: 0,
  claimCases: 0,
  gmv: 0,
  platformRevenue: 0,
};

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function money(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function claimStatusOf(value: unknown): string {
  if (!value || typeof value !== 'object') return 'NONE';
  const status = (value as { status?: unknown }).status;
  return typeof status === 'string' ? status : 'NONE';
}

export function DashboardPage() {
  const { branchScope, pricing } = useAdminAuth();
  const operational = useOperationalBranch();
  const { branches, branchName } = useHqBranch();
  const [score, setScore] = useState<BranchPerformance>(EMPTY);
  const [pendingUsers, setPendingUsers] = useState(0);
  const [pendingProducts, setPendingProducts] = useState(0);
  const [comparison, setComparison] = useState<BranchComparisonRow[]>([]);
  const [rules, setRules] = useState<BusinessRules>(fallbackRules);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!db || operational === '') return undefined;
    const database = db;
    let cancelled = false;
    async function load() {
      try {
        const users = await getDocs(operational
          ? query(collection(database, collectionNames.users), where('branchId', '==', operational))
          : collection(database, collectionNames.users));
        const products = await getDocs(operational
          ? query(collection(database, collectionNames.products), where('branchId', '==', operational))
          : collection(database, collectionNames.products));
        const orders = await getDocs(operational
          ? query(collection(database, collectionNames.orders), where('branchId', '==', operational))
          : collection(database, collectionNames.orders));
        const memberFacts = users.docs.map((item) => ({
          branchId: text(item.get('branchId')) || null,
          roles: Array.isArray(item.get('roles')) ? item.get('roles').filter((role: unknown): role is string => typeof role === 'string') : [],
        }));
        const productFacts = products.docs.map((item) => ({
          branchId: text(item.get('branchId')) || null,
          status: text(item.get('status')),
        }));
        const orderFacts = orders.docs.map((item) => ({
          branchId: text(item.get('branchId')) || null,
          status: text(item.get('status')),
          claimStatus: claimStatusOf(item.get('claim')),
          itemPrice: money(item.get('itemPrice')),
          commission: money(item.get('commission')),
          deliveryFee: money(item.get('deliveryFee')),
        }));
        const next = scoreBranchScope(operational, memberFacts, orderFacts, productFacts);
        const pendingUserCount = users.docs.filter((item) => item.get('verificationStatus') === 'PENDING').length;
        const pendingProductCount = products.docs.filter((item) => item.get('status') === 'PENDING_APPROVAL').length;
        const table = pricing && operational === null
          ? compareBranches(branches, memberFacts, orderFacts, productFacts)
          : [];
        if (!cancelled) {
          setScore(next);
          setPendingUsers(pendingUserCount);
          setPendingProducts(pendingProductCount);
          setComparison(table);
          setError('');
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'โหลดภาพรวมไม่สำเร็จ');
      }
    }
    void load();
    const stop = onSnapshot(doc(database, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), (snap) => {
      setRules(snap.exists() ? parseBusinessRules(snap.data()) : fallbackRules);
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [branches, operational, pricing]);

  const scopeLabel = operational ? branchName(operational) : 'รวมทุกสาขา (สำนักงานใหญ่)';

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">ภาพรวม</h1>
        <p className="mt-1 text-sm text-stone-600">{scopeLabel}</p>
      </div>
      {operational === '' || branchScope === '' ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      {error ? <p className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">ผู้ซื้อ</p>
          <p className="text-3xl font-bold">{score.buyers}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">ผู้ขาย</p>
          <p className="text-3xl font-bold">{score.sellers}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">สินค้ากำลังขาย</p>
          <p className="text-3xl font-bold">{score.activeProducts}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">ออเดอร์สำเร็จ</p>
          <p className="text-3xl font-bold">{score.successfulOrders}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">เคสเคลม</p>
          <p className="text-3xl font-bold">{score.claimCases}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">ยอดขายรวม (GMV)</p>
          <p className="text-2xl font-bold">{baht(score.gmv)}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">รายได้ค่าคอม+ค่าส่ง</p>
          <p className="text-2xl font-bold">{baht(score.platformRevenue)}</p>
        </article>
        <article className="rounded-2xl bg-amber-50 p-4">
          <p className="text-sm text-amber-800">เอกสารรออนุมัติ / สินค้ารออนุมัติ</p>
          <p className="text-2xl font-bold">{pendingUsers} / {pendingProducts}</p>
        </article>
      </div>

      {pricing && operational === null && comparison.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
          <h2 className="px-4 pt-4 font-bold">สรุปผลงานเปรียบเทียบรายสาขา</h2>
          <table className="mt-2 w-full min-w-[720px] text-left text-sm">
            <thead className="bg-emerald-50 text-stone-600">
              <tr>
                <th className="px-3 py-2">สาขา</th>
                <th className="px-3 py-2">ประเภท</th>
                <th className="px-3 py-2">ผู้ซื้อ</th>
                <th className="px-3 py-2">ผู้ขาย</th>
                <th className="px-3 py-2">ออเดอร์สำเร็จ</th>
                <th className="px-3 py-2">เคสเคลม</th>
                <th className="px-3 py-2">ยอดขายรวม</th>
                <th className="px-3 py-2">รายได้แพลตฟอร์ม</th>
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr key={row.branchId} className="border-t">
                  <td className="px-3 py-2 font-semibold">{row.name}</td>
                  <td className="px-3 py-2">{row.isHeadquarters ? 'สำนักงานใหญ่' : 'สาขา'}</td>
                  <td className="px-3 py-2">{row.buyers}</td>
                  <td className="px-3 py-2">{row.sellers}</td>
                  <td className="px-3 py-2">{row.successfulOrders}</td>
                  <td className="px-3 py-2">{row.claimCases}</td>
                  <td className="px-3 py-2">{baht(row.gmv)}</td>
                  <td className="px-3 py-2">{baht(row.platformRevenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <article className="rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="font-bold">อัตราและศูนย์กลางปัจจุบัน</h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div>ค่าคอม {Math.round(rules.commissionRate * 1000) / 10}% ขั้นต่ำ {rules.minCommissionThb} บาท</div>
          <div>ค่าส่ง {rules.deliveryRatePerKm} บาท/กม. ขั้นต่ำ {rules.minDeliveryFeeThb} บาท</div>
          <div>ขนาด S/M/L +{rules.sizeSurchargeThb.S}/+{rules.sizeSurchargeThb.M}/+{rules.sizeSurchargeThb.L} บาท</div>
          <div>รัศมี {rules.serviceRadiusKm} กม.</div>
          <div>Hub {rules.hub.lat.toFixed(5)}, {rules.hub.lng.toFixed(5)} ({rules.hub.label})</div>
          <div>K SHOP {rules.kshop.storeName} · {rules.kshop.merchantRef}</div>
        </dl>
      </article>
    </section>
  );
}
