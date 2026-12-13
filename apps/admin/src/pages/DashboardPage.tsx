import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  BUSINESS_RULES_DOC_ID,
  businessRules as fallbackRules,
  collectionNames,
  parseBusinessRules,
  type BusinessRules,
  type UserRole,
} from '@local2hand/shared';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { ROLE_LABEL } from '../lib/labels';

const ROLE_ORDER: UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin'];

export function DashboardPage() {
  const [roleCounts, setRoleCounts] = useState<Record<UserRole, number>>({
    buyer: 0, seller: 0, driver: 0, staff: 0, admin: 0,
  });
  const [pendingUsers, setPendingUsers] = useState(0);
  const [pendingProducts, setPendingProducts] = useState(0);
  const [rules, setRules] = useState<BusinessRules>(fallbackRules);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!db) return undefined;
    const database = db;
    let cancelled = false;
    async function load() {
      try {
        const users = await getDocs(collection(database, collectionNames.users));
        const counts: Record<UserRole, number> = { buyer: 0, seller: 0, driver: 0, staff: 0, admin: 0 };
        let pending = 0;
        users.forEach((item) => {
          const roles = item.get('roles');
          if (Array.isArray(roles)) {
            for (const role of ROLE_ORDER) {
              if (roles.includes(role)) counts[role] += 1;
            }
          }
          if (item.get('verificationStatus') === 'PENDING') pending += 1;
        });
        const products = await getDocs(query(
          collection(database, collectionNames.products),
          where('status', '==', 'PENDING_APPROVAL'),
        ));
        if (!cancelled) {
          setRoleCounts(counts);
          setPendingUsers(pending);
          setPendingProducts(products.size);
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
  }, []);

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-bold">ภาพรวม</h1>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ROLE_ORDER.map((role) => (
          <article key={role} className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="text-sm text-stone-500">{ROLE_LABEL[role]}</p>
            <p className="text-3xl font-bold">{roleCounts[role]}</p>
          </article>
        ))}
        <article className="rounded-2xl bg-amber-50 p-4">
          <p className="text-sm text-amber-800">เอกสารรออนุมัติ</p>
          <p className="text-3xl font-bold">{pendingUsers}</p>
        </article>
        <article className="rounded-2xl bg-amber-50 p-4">
          <p className="text-sm text-amber-800">สินค้ารออนุมัติ</p>
          <p className="text-3xl font-bold">{pendingProducts}</p>
        </article>
      </div>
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
