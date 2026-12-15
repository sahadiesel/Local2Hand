import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref } from 'firebase/storage';
import { collectionNames } from '@local2hand/shared';
import { db, functions, storage } from '../firebase';
import { BranchMark, useHqBranch, useOperationalBranch } from '../hqBranch';
import { baht } from '../lib/labels';

const STATUS_LABEL: Record<string, string> = {
  RESERVED: 'รอชำระเงิน',
  EXPIRED: 'หมดเวลา',
  PAID: 'ชำระแล้ว',
  CANCELLED: 'ยกเลิก',
  ASSIGNED: 'จัดรอบแล้ว',
  ASSIGNED_TRIP: 'จัดรอบรถแล้ว',
  PICKED_UP: 'รับของแล้ว',
  DELIVERED: 'ส่งแล้ว',
  PICKUP_REJECTED: 'ปฏิเสธรับของ',
  DISPUTED: 'กำลังเคลม เงินผู้ขายถูกระงับ',
  SETTLED: 'โอนผู้ขายแล้ว',
  REFUNDED: 'คืนเงิน',
};

interface OrderRow {
  id: string;
  title: string;
  status: string;
  distanceKm: number;
  estimated: boolean;
  deliveryFee: number;
  commission: number;
  totalBuyerPay: number;
  sellerNet: number;
  buyerId: string;
  sellerId: string;
  branchId: string | null;
  slipPath: string | null;
  paymentText: string;
  pickupText: string;
}

function readRow(id: string, data: Record<string, unknown>): OrderRow {
  const payment = data.payment && typeof data.payment === 'object' ? data.payment : null;
  const pickup = data.pickupReady && typeof data.pickupReady === 'object'
    ? data.pickupReady as { windowText?: unknown; note?: unknown }
    : null;
  const money = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  return {
    id,
    title: typeof data.productTitle === 'string' && data.productTitle.trim() ? data.productTitle : 'สินค้า',
    status: typeof data.status === 'string' ? data.status : '',
    distanceKm: money(data.routeDistanceKm),
    estimated: data.isEstimatedDistance === true,
    deliveryFee: money(data.deliveryFee),
    commission: money(data.commission),
    totalBuyerPay: money(data.totalBuyerPay),
    sellerNet: money(data.sellerNet),
    buyerId: typeof data.buyerId === 'string' ? data.buyerId : '',
    sellerId: typeof data.sellerId === 'string' ? data.sellerId : '',
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    slipPath: typeof data.slipStoragePath === 'string' ? data.slipStoragePath : null,
    paymentText: JSON.stringify(payment, null, 2),
    pickupText: pickup
      ? `${typeof pickup.windowText === 'string' ? pickup.windowText : ''} ${typeof pickup.note === 'string' ? pickup.note : ''}`.trim()
      : '',
  };
}

export function OrdersPage() {
  const operational = useOperationalBranch();
  const { branchName } = useHqBranch();
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [slipUrl, setSlipUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [probe, setProbe] = useState('');
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    if (!db || operational === '') return undefined;
    const listed = operational
      ? query(collection(db, collectionNames.orders), where('branchId', '==', operational))
      : query(collection(db, collectionNames.orders), orderBy('createdAt', 'desc'));
    return onSnapshot(listed, (snap) => {
      const next = snap.docs.map((item) => ({
        row: readRow(item.id, item.data()),
        createdAt: typeof item.get('createdAt') === 'string' ? item.get('createdAt') as string : '',
      }));
      next.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      setRows(next.map((item) => item.row));
    }, (cause) => setError(cause.message));
  }, [operational]);

  useEffect(() => {
    const row = rows.find((item) => item.id === openId);
    if (!storage || !row?.slipPath) {
      setSlipUrl(null);
      return undefined;
    }
    let cancelled = false;
    getDownloadURL(ref(storage, row.slipPath))
      .then((url) => {
        if (!cancelled) setSlipUrl(url);
      })
      .catch(() => {
        if (!cancelled) setSlipUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [openId, rows]);

  async function probeSlip() {
    if (!functions || !file) return;
    setProbing(true);
    setError('');
    setProbe('');
    try {
      const image = await readFile(file);
      const call = httpsCallable(functions, 'testKShopSlipVerification');
      const result = await call({ slipImageBase64: image });
      setProbe(JSON.stringify(result.data, null, 2));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ตรวจสลิปไม่สำเร็จ');
    } finally {
      setProbing(false);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">คำสั่งซื้อและสลิป</h1>
        <p className="mt-1 text-sm text-stone-600">
          {operational ? `ประวัติซื้อขายในสาขา ${branchName(operational)}` : 'ดูสถานะ ระยะทาง ค่าส่ง และค่าคอม รูปสลิปเปิดได้เมื่อผู้ซื้ออัปโหลดไว้'}
        </p>
      </div>
      {operational === '' ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}

      <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="font-bold">ทดสอบตรวจสลิป K SHOP (โอนจริง 1 บาท)</h2>
        <p className="text-sm text-stone-600">เรียก testKShopSlipVerification แล้วแสดงข้อมูลที่แปลงแล้วพร้อม rawResponse จาก SlipOK ไม่ตัดเงินและไม่เปลี่ยนสถานะออเดอร์</p>
        <input type="file" accept="image/*" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <button type="button" disabled={!file || probing} onClick={() => void probeSlip()} className="rounded-xl bg-pine px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          {probing ? 'กำลังตรวจ…' : 'ตรวจสลิปทดสอบ'}
        </button>
        {probe ? <pre className="overflow-auto rounded-xl bg-stone-900 p-3 text-xs text-emerald-100">{probe}</pre> : null}
      </div>

      {rows.length === 0 ? <p className="rounded-2xl bg-white p-6 text-stone-500">ยังไม่มีคำสั่งซื้อ</p> : null}
      <div className="grid gap-3">
        {rows.map((row) => (
          <article key={row.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{row.title}</h2>
                <p className="mt-1"><BranchMark branchId={row.branchId} /></p>
                <p className="text-sm text-stone-600">{STATUS_LABEL[row.status] ?? row.status} · {row.id}</p>
                <p className="mt-1 text-sm">
                  ระยะทาง {row.distanceKm.toFixed(1)} กม.{row.estimated ? ' (ประมาณ)' : ''} · ค่าส่ง {baht(row.deliveryFee)} · ค่าคอม {baht(row.commission)}
                </p>
                <p className="text-sm">ผู้ซื้อจ่าย {baht(row.totalBuyerPay)} · ผู้ขายรับ {baht(row.sellerNet)}</p>
                {row.pickupText ? <p className="text-sm text-pine">พร้อมให้รับ: {row.pickupText}</p> : null}
              </div>
              <button type="button" onClick={() => setOpenId((current) => (current === row.id ? null : row.id))} className="rounded-xl border px-3 py-2 text-sm font-semibold">
                {openId === row.id ? 'ย่อ' : 'ดูสลิป'}
              </button>
            </div>
            {openId === row.id ? (
              <div className="mt-3 grid gap-3 border-t pt-3 md:grid-cols-[220px_1fr]">
                {slipUrl ? <img src={slipUrl} alt="สลิป" className="max-h-72 rounded-xl object-contain" /> : <p className="text-sm text-stone-500">ไม่มีรูปสลิป</p>}
                <pre className="overflow-auto rounded-xl bg-stone-50 p-3 text-xs text-stone-700">{row.paymentText}</pre>
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('อ่านไฟล์ไม่สำเร็จ'));
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.readAsDataURL(file);
  });
}
