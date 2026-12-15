import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { collectionNames, type ItemSize, type ProductStatus } from '@local2hand/shared';
import { db } from '../firebase';
import { BranchMark, useHqBranch, useOperationalBranch } from '../hqBranch';
import { baht } from '../lib/labels';

type ProductFilter = 'ALL' | 'PENDING_APPROVAL' | 'ACTIVE' | 'RESERVED' | 'SOLD' | 'REJECTED' | 'CANCELLED_BY_SELLER';

type ReviewProduct = {
  id: string;
  title: string;
  category: string;
  size: ItemSize | string;
  price: number;
  photoUrl: string | null;
  area: string;
  condition: string;
  status: string;
  branchId: string | null;
  note: string | null;
  createdAt: string;
};

const FILTERS: { id: ProductFilter; label: string }[] = [
  { id: 'ALL', label: 'ทั้งหมด' },
  { id: 'PENDING_APPROVAL', label: 'รออนุมัติ' },
  { id: 'ACTIVE', label: 'กำลังขาย' },
  { id: 'RESERVED', label: 'ถูกจอง' },
  { id: 'SOLD', label: 'ขายแล้ว' },
  { id: 'REJECTED', label: 'ไม่อนุมัติ' },
  { id: 'CANCELLED_BY_SELLER', label: 'ผู้ขายยกเลิก' },
];

const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: 'รออนุมัติ',
  ACTIVE: 'กำลังขาย',
  RESERVED: 'ถูกจอง',
  SOLD: 'ขายแล้ว',
  REJECTED: 'ไม่อนุมัติ',
  REMOVED: 'นำออก',
  CANCELLED_BY_SELLER: 'ผู้ขายยกเลิก',
};

export function ProductsPage() {
  const operational = useOperationalBranch();
  const { branchName } = useHqBranch();
  const [rows, setRows] = useState<ReviewProduct[]>([]);
  const [filter, setFilter] = useState<ProductFilter>('PENDING_APPROVAL');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!db || operational === '') return undefined;
    const listed = operational
      ? query(collection(db, collectionNames.products), where('branchId', '==', operational))
      : collection(db, collectionNames.products);
    return onSnapshot(listed, (snap) => {
      const next = snap.docs.map((item) => {
        const photos = item.get('photoUrls');
        const status = item.get('status');
        return {
          id: item.id,
          title: typeof item.get('title') === 'string' ? item.get('title') : 'สินค้า',
          category: typeof item.get('category') === 'string' ? item.get('category') : '—',
          size: typeof item.get('size') === 'string' ? item.get('size') : '—',
          price: typeof item.get('price') === 'number' ? item.get('price') : 0,
          photoUrl: Array.isArray(photos) && typeof photos[0] === 'string' ? photos[0] : null,
          area: typeof item.get('approxAreaText') === 'string' ? item.get('approxAreaText') : '',
          condition: item.get('condition') === 'NEW' ? 'มือหนึ่ง' : 'มือสอง',
          status: typeof status === 'string' ? status : '',
          branchId: typeof item.get('branchId') === 'string' && item.get('branchId') ? item.get('branchId') as string : null,
          note: typeof item.get('moderationNote') === 'string' ? item.get('moderationNote') : null,
          createdAt: typeof item.get('createdAt') === 'string' ? item.get('createdAt') : '',
        };
      });
      next.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      setRows(next);
    }, (cause) => setError(cause.message));
  }, [operational]);

  const visible = rows.filter((item) => filter === 'ALL' || item.status === filter);

  async function decide(id: string, status: Extract<ProductStatus, 'ACTIVE' | 'REJECTED'>) {
    if (!db) return;
    const note = notes[id]?.trim() ?? '';
    if (status === 'REJECTED' && !note) {
      setError('ใส่เหตุผลก่อนไม่อนุมัติสินค้า');
      return;
    }
    setBusyId(id);
    setError('');
    try {
      await updateDoc(doc(db, collectionNames.products, id), {
        status,
        moderationNote: status === 'REJECTED' ? note : null,
        updatedAt: new Date().toISOString(),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'อัปเดตสินค้าไม่สำเร็จ');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold">ตรวจสอบและอนุมัติโพสต์สินค้า</h1>
      <p className="text-sm text-stone-600">
        {operational ? `แสดงเฉพาะสินค้าในสาขา ${branchName(operational)}` : 'สลับดูได้ทุกสถานะ เพื่อตรวจรายการลงขายย้อนหลัง ปุ่มอนุมัติใช้กับรายการที่รออนุมัติ'}
      </p>
      {operational === '' ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`rounded-full px-3 py-1 text-sm font-semibold ${filter === item.id ? 'bg-pine text-white' : 'bg-white text-stone-700'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {visible.length === 0 ? <p className="rounded-2xl bg-white p-6 text-stone-500">ไม่มีสินค้าในสถานะนี้</p> : null}
      <div className="grid gap-4">
        {visible.map((item) => (
          <article key={item.id} className="grid gap-4 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-[160px_1fr]">
            {item.photoUrl ? <img src={item.photoUrl} alt="" className="h-40 w-full rounded-xl object-cover" /> : <div className="h-40 rounded-xl bg-stone-100" />}
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-pine">{STATUS_LABEL[item.status] ?? item.status}</p>
              <h2 className="text-lg font-bold">{item.title}</h2>
              <p className="mt-1"><BranchMark branchId={item.branchId} /></p>
              <p className="text-sm text-stone-600">{item.category} · {item.condition} · ขนาด {item.size} · {item.area}</p>
              <p className="mt-1 text-xl font-bold text-pine">{baht(item.price)}</p>
              {item.status === 'REJECTED' && item.note ? <p className="mt-2 text-sm text-red-800">เหตุผล: {item.note}</p> : null}
              {item.status === 'PENDING_APPROVAL' ? (
                <>
                  <textarea
                    className="mt-3 w-full rounded-xl border px-3 py-2 text-sm"
                    rows={2}
                    placeholder="เหตุผล หากไม่อนุมัติ"
                    value={notes[item.id] ?? ''}
                    onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))}
                  />
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busyId === item.id} onClick={() => void decide(item.id, 'ACTIVE')} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white">อนุมัติขึ้นหน้าฟีด</button>
                    <button type="button" disabled={busyId === item.id} onClick={() => void decide(item.id, 'REJECTED')} className="rounded-xl bg-red-700 px-3 py-2 text-sm font-bold text-white">ไม่อนุมัติ</button>
                  </div>
                </>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
