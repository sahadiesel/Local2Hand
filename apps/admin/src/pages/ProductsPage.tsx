import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { collectionNames, type ItemSize } from '@local2hand/shared';
import { db } from '../firebase';
import { baht } from '../lib/labels';

type PendingProduct = {
  id: string;
  title: string;
  category: string;
  size: ItemSize | string;
  price: number;
  photoUrl: string | null;
  area: string;
  condition: string;
};

export function ProductsPage() {
  const [rows, setRows] = useState<PendingProduct[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!db) return undefined;
    const pending = query(collection(db, collectionNames.products), where('status', '==', 'PENDING_APPROVAL'));
    return onSnapshot(pending, (snap) => {
      setRows(snap.docs.map((item) => {
        const photos = item.get('photoUrls');
        return {
          id: item.id,
          title: typeof item.get('title') === 'string' ? item.get('title') : 'สินค้า',
          category: typeof item.get('category') === 'string' ? item.get('category') : '—',
          size: typeof item.get('size') === 'string' ? item.get('size') : '—',
          price: typeof item.get('price') === 'number' ? item.get('price') : 0,
          photoUrl: Array.isArray(photos) && typeof photos[0] === 'string' ? photos[0] : null,
          area: typeof item.get('approxAreaText') === 'string' ? item.get('approxAreaText') : '',
          condition: item.get('condition') === 'NEW' ? 'มือหนึ่ง' : 'มือสอง',
        };
      }));
    }, (cause) => setError(cause.message));
  }, []);

  async function decide(id: string, status: 'ACTIVE' | 'REJECTED') {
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
      <p className="text-sm text-stone-600">อนุมัติแล้วสินค้าจะโผล่ในฟีดของแอปมือถือ ไม่อนุมัติจะเป็นสถานะ REJECTED พร้อมเหตุผลในโปรไฟล์ผู้ขาย</p>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {rows.length === 0 ? <p className="rounded-2xl bg-white p-6 text-stone-500">ไม่มีสินค้าที่รออนุมัติ</p> : null}
      <div className="grid gap-4">
        {rows.map((item) => (
          <article key={item.id} className="grid gap-4 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-[160px_1fr]">
            {item.photoUrl ? <img src={item.photoUrl} alt="" className="h-40 w-full rounded-xl object-cover" /> : <div className="h-40 rounded-xl bg-stone-100" />}
            <div>
              <h2 className="text-lg font-bold">{item.title}</h2>
              <p className="text-sm text-stone-600">{item.category} · {item.condition} · ขนาด {item.size} · {item.area}</p>
              <p className="mt-1 text-xl font-bold text-pine">{baht(item.price)}</p>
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
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
