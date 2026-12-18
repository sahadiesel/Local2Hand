import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where, type Query } from 'firebase/firestore';
import {
  bangkokDateKey,
  bangkokYearMonth,
  buyerRefundDue,
  collectionNames,
  kshopDayPayIn,
  payoutAmount,
  readOrderClaim,
  type PayoutOrderFacts,
} from '@local2hand/shared';
import type { AdminPage } from '../components/Shell';
import { useAdminAuth } from '../auth';
import { db } from '../firebase';
import { useOperationalBranch } from '../hqBranch';

type Counts = Partial<Record<AdminPage, number>>;

interface PayInRow {
  orderId: string;
  status: string;
  totalBuyerPay: number;
  verifiedAt: string | null;
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function scoped(name: string, branchId: string | null): Query {
  const database = db;
  if (!database) throw new Error('Firestore is not configured');
  const listed = collection(database, name);
  return branchId ? query(listed, where('branchId', '==', branchId)) : listed;
}

function readPayout(id: string, data: Record<string, unknown>): PayoutOrderFacts | null {
  if (typeof data.status !== 'string' || typeof data.sellerNet !== 'number') return null;
  const claim = readOrderClaim(data.claim);
  return {
    orderId: id,
    buyerId: typeof data.buyerId === 'string' ? data.buyerId : '',
    sellerId: typeof data.sellerId === 'string' ? data.sellerId : '',
    branchId: textOrNull(data.branchId),
    status: data.status,
    claimStatus: claim.status,
    itemPrice: numberOf(data.itemPrice),
    commission: numberOf(data.commission),
    deliveryFee: numberOf(data.deliveryFee),
    totalBuyerPay: numberOf(data.totalBuyerPay),
    sellerNet: data.sellerNet,
    adjustedCommissionFee: claim.adjustedCommissionFee,
    adjustedSellerNetPayout: claim.adjustedSellerNetPayout,
    buyerRefundAmount: claim.buyerRefundAmount,
    returnDeliveryFee: claim.returnDeliveryFee,
    returnFeeStatus: claim.returnFeeStatus,
    payoutEligibleAt: textOrNull(data.payoutEligibleAt),
    payoutBatchId: textOrNull(data.payoutBatchId),
    settledAt: textOrNull(data.settledAt),
    refundedAt: textOrNull(data.refundedAt),
  };
}

function verifiedAtOf(data: Record<string, unknown>): string | null {
  const payment = data.payment;
  if (!payment || typeof payment !== 'object') return null;
  const at = (payment as { verifiedAt?: unknown }).verifiedAt;
  return typeof at === 'string' ? at : null;
}

function currentMonthPrefix(nowMs: number): string {
  const raw = bangkokYearMonth(nowMs);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function openKshopDays(payIns: readonly PayInRow[], saved: ReadonlyMap<string, number>, nowMs: number): number {
  const month = currentMonthPrefix(nowMs);
  const dates = new Set<string>();
  for (const row of payIns) {
    if (!row.verifiedAt) continue;
    const date = bangkokDateKey(row.verifiedAt);
    if (date?.startsWith(month)) dates.add(date);
  }
  let open = 0;
  for (const date of dates) {
    if (kshopDayPayIn(payIns, date).systemPayIn <= 0) continue;
    const difference = saved.get(date);
    if (difference === undefined || difference !== 0) open += 1;
  }
  return open;
}

/** Live queue sizes for the sidebar. Zero means the yellow count stays hidden. */
export function useMenuCounts(): Counts {
  const operational = useOperationalBranch();
  const { pricing } = useAdminAuth();
  const [counts, setCounts] = useState<Counts>({});

  useEffect(() => {
    if (!db || operational === '') {
      setCounts({});
      return undefined;
    }
    const branchId = operational;
    const stops: Array<() => void> = [];
    const patch = (next: Counts) => setCounts((current) => ({ ...current, ...next }));

    stops.push(onSnapshot(scoped(collectionNames.users, branchId), (snap) => {
      const users = snap.docs.filter((item) => {
        const status = item.get('verificationStatus');
        return status === 'PENDING' || status == null;
      }).length;
      patch({ users });
    }, () => patch({ users: 0 })));

    stops.push(onSnapshot(scoped(collectionNames.products, branchId), (snap) => {
      const products = snap.docs.filter((item) => item.get('status') === 'PENDING_APPROVAL').length;
      patch({ products });
    }, () => patch({ products: 0 })));

    stops.push(onSnapshot(scoped(collectionNames.supportTickets, branchId), (snap) => {
      const support = snap.docs.filter((item) => {
        const status = item.get('status');
        return status === 'OPEN' || status === 'IN_PROGRESS';
      }).length;
      patch({ support });
    }, () => patch({ support: 0 })));

    const ordersQuery = scoped(collectionNames.orders, branchId);
    const batchesQuery = scoped(collectionNames.payoutBatches, branchId);
    let payouts: PayoutOrderFacts[] = [];
    let payIns: PayInRow[] = [];
    let pendingBatches = 0;
    let batchesReady = false;
    let savedDays = new Map<string, number>();
    let daysReady = !pricing;

    function publishOrders() {
      const now = Date.now();
      const ready = payouts.filter((order) => payoutAmount(order, now) !== null).length;
      const refunds = payouts.filter((order) => buyerRefundDue(order) !== null).length;
      const claims = new Set(payouts.flatMap((order) => (
        order.status === 'DISPUTED' || order.returnFeeStatus === 'PENDING_SELLER_PAYMENT' ? [order.orderId] : []
      ))).size;
      const reserved = payouts.filter((order) => order.status === 'RESERVED').length;
      patch({
        orders: reserved,
        claims,
        finance: batchesReady ? ready + refunds + pendingBatches : 0,
        reconciliation: daysReady ? openKshopDays(payIns, savedDays, now) : 0,
      });
    }

    stops.push(onSnapshot(ordersQuery, (snap) => {
      payouts = [];
      payIns = [];
      for (const item of snap.docs) {
        const data = item.data();
        const payout = readPayout(item.id, data);
        if (!payout) continue;
        payouts.push(payout);
        payIns.push({
          orderId: item.id,
          status: payout.status,
          totalBuyerPay: payout.totalBuyerPay,
          verifiedAt: verifiedAtOf(data),
        });
      }
      publishOrders();
    }, () => {
      payouts = [];
      payIns = [];
      publishOrders();
    }));

    stops.push(onSnapshot(batchesQuery, (snap) => {
      batchesReady = true;
      pendingBatches = snap.docs.filter((item) => item.get('status') === 'PENDING').length;
      publishOrders();
    }, () => {
      batchesReady = true;
      pendingBatches = 0;
      publishOrders();
    }));

    if (pricing) {
      stops.push(onSnapshot(collection(db, collectionNames.kshopReconciliations), (snap) => {
        daysReady = true;
        savedDays = new Map(snap.docs.flatMap((item) => {
          const difference = item.get('difference');
          return typeof difference === 'number' ? [[item.id, difference] as const] : [];
        }));
        publishOrders();
      }, () => {
        daysReady = true;
        savedDays = new Map();
        publishOrders();
      }));
    }

    return () => {
      for (const stop of stops) stop();
    };
  }, [operational, pricing]);

  return counts;
}
