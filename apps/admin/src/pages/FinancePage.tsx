import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import QRCode from 'qrcode';
import {
  buyerRefundDue,
  collectionNames,
  payoutAmount,
  readOrderClaim,
  walletBuckets,
  type PayoutOrderFacts,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions, storage } from '../firebase';
import { BranchMark, useHqBranch } from '../hqBranch';
import { baht } from '../lib/labels';

type Tab = 'payout' | 'refund' | 'returnFee';

interface BatchRow {
  id: string;
  sellerId: string;
  branchId: string | null;
  serviceDate: string;
  netAmount: number;
  status: string;
  orderIds: string[];
  qrPayload: string | null;
  slipUrl: string | null;
}

function money(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readFacts(id: string, data: Record<string, unknown>): PayoutOrderFacts {
  const claim = readOrderClaim(data.claim);
  return {
    orderId: id,
    buyerId: text(data.buyerId),
    sellerId: text(data.sellerId),
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    status: text(data.status),
    claimStatus: claim.status,
    itemPrice: money(data.itemPrice),
    commission: money(data.commission),
    deliveryFee: money(data.deliveryFee),
    totalBuyerPay: money(data.totalBuyerPay),
    sellerNet: money(data.sellerNet),
    adjustedCommissionFee: claim.adjustedCommissionFee,
    adjustedSellerNetPayout: claim.adjustedSellerNetPayout,
    buyerRefundAmount: claim.buyerRefundAmount,
    returnDeliveryFee: claim.returnDeliveryFee,
    returnFeeStatus: claim.returnFeeStatus,
    payoutEligibleAt: typeof data.payoutEligibleAt === 'string' ? data.payoutEligibleAt : null,
    payoutBatchId: typeof data.payoutBatchId === 'string' ? data.payoutBatchId : null,
    settledAt: typeof data.settledAt === 'string' ? data.settledAt : null,
    refundedAt: typeof data.refundedAt === 'string' ? data.refundedAt : null,
  };
}

function readBatch(id: string, data: Record<string, unknown>): BatchRow | null {
  if (typeof data.sellerId !== 'string' || typeof data.netAmount !== 'number') return null;
  return {
    id,
    sellerId: data.sellerId,
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    serviceDate: text(data.serviceDate),
    netAmount: data.netAmount,
    status: text(data.status),
    orderIds: Array.isArray(data.orderIds) ? data.orderIds.filter((item): item is string => typeof item === 'string') : [],
    qrPayload: typeof data.qrPayload === 'string' && data.qrPayload ? data.qrPayload : null,
    slipUrl: typeof data.slipUrl === 'string' ? data.slipUrl : null,
  };
}

function messageOf(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

export function FinancePage() {
  const { pricing } = useAdminAuth();
  const { branches } = useHqBranch();
  const [financeBranch, setFinanceBranch] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('payout');
  const [orders, setOrders] = useState<PayoutOrderFacts[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [now, setNow] = useState(Date.now());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!db) return undefined;
    const stopOrders = onSnapshot(collection(db, collectionNames.orders), (snap) => {
      setOrders(snap.docs.map((item) => readFacts(item.id, item.data())));
    }, (cause) => setError(messageOf(cause)));
    const stopBatches = onSnapshot(collection(db, collectionNames.payoutBatches), (snap) => {
      setBatches(snap.docs.flatMap((item) => {
        const row = readBatch(item.id, item.data());
        return row ? [row] : [];
      }));
    }, (cause) => setError(messageOf(cause)));
    return () => {
      stopOrders();
      stopBatches();
    };
  }, []);

  const scopedOrders = useMemo(
    () => (financeBranch ? orders.filter((order) => order.branchId === financeBranch) : orders),
    [financeBranch, orders],
  );
  const buckets = useMemo(() => walletBuckets(scopedOrders, now), [now, scopedOrders]);
  const ready = scopedOrders.filter((order) => payoutAmount(order, now) !== null);
  const waitingWindow = scopedOrders.filter((order) => (
    order.status === 'DELIVERED'
    && order.claimStatus !== 'OPEN'
    && !order.payoutBatchId
    && !order.settledAt
    && payoutAmount(order, now) === null
  ));
  const refunds = scopedOrders.filter((order) => buyerRefundDue(order) !== null);
  const returnFees = scopedOrders.filter((order) => order.returnFeeStatus !== 'NONE');
  const pendingBatches = batches.filter((batch) => {
    if (batch.status !== 'PENDING') return false;
    if (!financeBranch) return true;
    if (batch.branchId) return batch.branchId === financeBranch;
    const related = orders.filter((order) => batch.orderIds.includes(order.orderId));
    return related.length > 0 && related.every((order) => order.branchId === financeBranch);
  });

  async function call<T>(name: string, payload: unknown): Promise<T> {
    if (!functions || !pricing) throw new Error('เฉพาะแอดมิน');
    const fn = httpsCallable(functions, name);
    const result = await fn(payload);
    return result.data as T;
  }

  async function createBatches() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await call<{ batches: { orderCount: number }[] }>('createDailyPayoutBatch', {});
      setMessage(`สร้างชุดโอน ${result.batches.length} ชุด จากออเดอร์ที่พ้น 24 ชั่วโมงแล้ว`);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function advance(orderIds: string[]) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await call<{ orderIds: string[] }>('advancePayoutEligibilityForTest', { testMode: true, orderIds });
      setMessage(`เร่งเวลาทดสอบแล้ว ${result.orderIds.length} ออเดอร์ ยังไม่ได้โอนเงิน`);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function uploadAndConfirm(batchId: string, file: File) {
    if (!storage) return;
    if (!file.type.startsWith('image/') || file.size > 1024 * 1024) {
      setError('สลิปต้องเป็นรูปและไม่เกิน 1 MB');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const fileRef = ref(storage, `payout_slips/${batchId}/${Date.now()}.jpg`);
      await uploadBytes(fileRef, file, { contentType: file.type });
      const payoutSlipUrl = await getDownloadURL(fileRef);
      await call('confirmSellerPayout', { batchId, payoutSlipUrl });
      setMessage('บันทึกการโอนผู้ขาย และออกใบเสร็จแล้ว');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRefund(orderId: string, file: File) {
    if (!storage) return;
    if (!file.type.startsWith('image/') || file.size > 1024 * 1024) {
      setError('สลิปต้องเป็นรูปและไม่เกิน 1 MB');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const fileRef = ref(storage, `refund_slips/${orderId}/${Date.now()}.jpg`);
      await uploadBytes(fileRef, file, { contentType: file.type });
      const buyerRefundSlipUrl = await getDownloadURL(fileRef);
      await call('confirmBuyerRefund', { orderId, buyerRefundSlipUrl });
      setMessage('บันทึกการคืนเงินผู้ซื้อแล้ว');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function settleReturnFee(orderId: string, method: 'PAID' | 'DEDUCTED') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await call('markReturnFeeSettled', { orderId, method });
      setMessage('บันทึกค่าส่งคืนแล้ว');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">การเงินและคิวโอนคืน (Finance & Payouts)</h1>
        <p className="mt-1 text-sm text-stone-600">เงินพักแยกตามช่วง และคิวโอนหลังครบระยะเคลม การรับเงินและการโอนอยู่ที่สำนักงานใหญ่</p>
      </div>
      <label className="flex flex-wrap items-center gap-3 text-sm font-semibold">
        ดูยอดตามสาขา
        <select
          className="rounded-xl border px-3 py-2"
          value={financeBranch ?? ''}
          onChange={(event) => setFinanceBranch(event.target.value || null)}
        >
          <option value="">รวมทุกสาขา</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>{branch.name}</option>
          ))}
        </select>
      </label>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}
      {!pricing ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">พนักงานดูยอดได้ การโอนและการคืนเงินทำได้เฉพาะแอดมิน</p> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Card title="เงินพักระหว่างขนส่ง" amount={buckets.inTransit} />
        <Card title="เงินพักรอครบ 24 ชม." amount={buckets.awaitingWindow} />
        <Card title="เงินถูกระงับจากเคสเคลม" amount={buckets.disputed} />
        <Card title="เจ้าหนี้พร้อมโอนคืนผู้ขาย" amount={buckets.readyToPay} />
        <Card title="รายได้สุทธิบริษัท" amount={buckets.companyCommission + buckets.companyDelivery} detail={`ค่าคอม ${baht(buckets.companyCommission)} · ค่าส่ง ${baht(buckets.companyDelivery)}`} />
      </div>

      <div className="flex flex-wrap gap-2">
        <TabButton current={tab} id="payout" label="คิวโอนคืนผู้ขาย" onPick={setTab} />
        <TabButton current={tab} id="refund" label="คิวคืนเงินผู้ซื้อ" onPick={setTab} />
        <TabButton current={tab} id="returnFee" label="ค่าส่งคืนจากผู้ขาย" onPick={setTab} />
      </div>

      {tab === 'payout' ? (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <h2 className="font-bold">ออเดอร์ที่พร้อมโอน ({ready.length})</h2>
            <ul className="mt-2 space-y-1 text-sm text-stone-700">
              {ready.map((order) => (
                <li key={order.orderId} className="flex flex-wrap items-center gap-2">
                  <BranchMark branchId={order.branchId} />
                  <span>{order.orderId} · ผู้ขาย {order.sellerId} · {baht(payoutAmount(order, now) ?? 0)}</span>
                </li>
              ))}
              {ready.length === 0 ? <li>ยังไม่มีออเดอร์ที่พ้น 24 ชั่วโมง</li> : null}
            </ul>
            <button type="button" disabled={!pricing || busy || ready.length === 0} onClick={() => void createBatches()} className="mt-3 rounded-xl bg-pine px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              สร้างชุดโอนวันนี้
            </button>
          </div>
          <div className="rounded-2xl bg-amber-50 p-4">
            <h2 className="font-bold">โหมดทดสอบ: เร่งเวลาให้พ้น 24 ชม.</h2>
            <p className="mt-1 text-sm text-amber-950">ใช้ซ้อมสร้างชุดโอนเท่านั้น ไม่ได้โอนเงินจริง ({waitingWindow.length} ออเดอร์)</p>
            <button type="button" disabled={!pricing || busy || waitingWindow.length === 0} onClick={() => void advance(waitingWindow.map((order) => order.orderId))} className="mt-3 rounded-xl border border-amber-700 px-4 py-2 text-sm font-bold text-amber-950 disabled:opacity-50">
              เร่งเวลาออเดอร์ที่รอครบกำหนด
            </button>
          </div>
          {pendingBatches.map((batch) => (
            <BatchCard key={batch.id} batch={batch} busy={busy} enabled={pricing} onSlip={(file) => void uploadAndConfirm(batch.id, file)} />
          ))}
        </div>
      ) : null}

      {tab === 'refund' ? (
        <div className="space-y-3">
          {refunds.length === 0 ? <p className="text-sm text-stone-600">ไม่มีคิวคืนเงินผู้ซื้อ</p> : null}
          {refunds.map((order) => (
            <div key={order.orderId} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="font-bold">{order.orderId}</p>
              <p className="mt-1"><BranchMark branchId={order.branchId} /></p>
              <p className="text-sm text-stone-600">
                {order.status === 'CANCELLED_BY_BUYER' ? 'ผู้ซื้อยกเลิกก่อนรถรับ' : `${order.status} · ${order.claimStatus}`}
                {' '}· คืน {baht(buyerRefundDue(order) ?? 0)}
              </p>
              <label className="mt-3 block text-sm font-semibold">
                สลิปคืนเงิน (รูปไม่เกิน 1 MB)
                <input type="file" accept="image/*" disabled={!pricing || busy} className="mt-1 block" onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void confirmRefund(order.orderId, file);
                }} />
              </label>
            </div>
          ))}
        </div>
      ) : null}

      {tab === 'returnFee' ? (
        <div className="space-y-3">
          {returnFees.length === 0 ? <p className="text-sm text-stone-600">ไม่มีค่าส่งคืน</p> : null}
          {returnFees.map((order) => (
            <div key={order.orderId} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="font-bold">{order.orderId}</p>
              <p className="mt-1"><BranchMark branchId={order.branchId} /></p>
              <p className="text-sm text-stone-600">{baht(order.returnDeliveryFee ?? 0)} · {order.returnFeeStatus}</p>
              {order.returnFeeStatus === 'PENDING_SELLER_PAYMENT' ? (
                <div className="mt-3 flex gap-2">
                  <button type="button" disabled={!pricing || busy} onClick={() => void settleReturnFee(order.orderId, 'PAID')} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white disabled:opacity-50">รับเงินแล้ว</button>
                  <button type="button" disabled={!pricing || busy} onClick={() => void settleReturnFee(order.orderId, 'DEDUCTED')} className="rounded-xl border px-3 py-2 text-sm font-bold disabled:opacity-50">หักจากยอดผู้ขาย</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function Card({ title, amount, detail }: { title: string; amount: number; detail?: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="text-sm font-semibold text-stone-600">{title}</p>
      <p className="mt-2 text-xl font-bold text-pine">{baht(amount)}</p>
      {detail ? <p className="mt-1 text-xs text-stone-500">{detail}</p> : null}
    </div>
  );
}

function TabButton({ current, id, label, onPick }: { current: Tab; id: Tab; label: string; onPick: (id: Tab) => void }) {
  const on = current === id;
  return (
    <button type="button" onClick={() => onPick(id)} className={`rounded-xl px-3 py-2 text-sm font-bold ${on ? 'bg-pine text-white' : 'bg-white'}`}>
      {label}
    </button>
  );
}

function BatchCard({ batch, busy, enabled, onSlip }: {
  batch: BatchRow;
  busy: boolean;
  enabled: boolean;
  onSlip: (file: File) => void;
}) {
  const [qr, setQr] = useState('');
  useEffect(() => {
    if (!batch.qrPayload) {
      setQr('');
      return undefined;
    }
    let live = true;
    QRCode.toDataURL(batch.qrPayload, { margin: 1, width: 220 })
      .then((url) => {
        if (live) setQr(url);
      })
      .catch(() => {
        if (live) setQr('');
      });
    return () => {
      live = false;
    };
  }, [batch.qrPayload]);
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="font-bold">ชุด {batch.id}</p>
      <p className="mt-1"><BranchMark branchId={batch.branchId} /></p>
      <p className="text-sm text-stone-600">{batch.serviceDate} · ผู้ขาย {batch.sellerId} · {baht(batch.netAmount)} · {batch.orderIds.length} ออเดอร์</p>
      {qr ? <img src={qr} alt="PromptPay QR ล็อกยอดสุทธิ" className="mt-3 h-44 w-44" /> : <p className="mt-3 text-sm text-stone-500">ไม่มี QR เพราะผู้ขายยังไม่ใส่ PromptPay โอนตามยอดสุทธิได้</p>}
      <label className="mt-3 block text-sm font-semibold">
        แนบสลิปโอนคืน (รูปไม่เกิน 1 MB)
        <input type="file" accept="image/*" disabled={!enabled || busy} className="mt-1 block" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onSlip(file);
        }} />
      </label>
    </div>
  );
}
