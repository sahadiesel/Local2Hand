import { useMemo, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

interface ProductRow {
  id: string;
  title: string;
  status: string;
  orderStatus: string | null;
  fileCount: number;
  anchorAt: string;
}

interface TripRow {
  id: string;
  tripDate: string;
  status: string;
  fileCount: number;
  anchorAt: string;
}

interface ListResult {
  retentionDays: number;
  products: ProductRow[];
  trips: TripRow[];
}

interface PurgeResult {
  deletedFiles: number;
  products: number;
  trips: number;
}

function messageOf(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

function ageDays(anchorAt: string): string {
  const ms = Date.parse(anchorAt);
  if (Number.isNaN(ms)) return '-';
  return String(Math.floor((Date.now() - ms) / 86_400_000));
}

export function StoragePage() {
  const [days, setDays] = useState(30);
  const [testMode, setTestMode] = useState(false);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [trips, setTrips] = useState<TripRow[]>([]);
  const [pickedProducts, setPickedProducts] = useState<string[]>([]);
  const [pickedTrips, setPickedTrips] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState('');

  const fileCount = useMemo(() => {
    const productFiles = products.filter((row) => pickedProducts.includes(row.id)).reduce((sum, row) => sum + row.fileCount, 0);
    const tripFiles = trips.filter((row) => pickedTrips.includes(row.id)).reduce((sum, row) => sum + row.fileCount, 0);
    return productFiles + tripFiles;
  }, [pickedProducts, pickedTrips, products, trips]);

  async function loadList(keepSummary = false) {
    if (!functions) return;
    setBusy(true);
    setError('');
    if (!keepSummary) setSummary('');
    try {
      const call = httpsCallable<{ retentionDays: number; testMode: boolean }, ListResult>(functions, 'listPurgeableMedia');
      const result = await call({ retentionDays: days, testMode });
      setProducts(result.data.products);
      setTrips(result.data.trips);
      setPickedProducts([]);
      setPickedTrips([]);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function purge() {
    if (!functions) return;
    setBusy(true);
    setError('');
    try {
      const call = httpsCallable<Record<string, unknown>, PurgeResult>(functions, 'purgeOldMedia');
      const result = await call({
        retentionDays: days,
        testMode,
        productIds: pickedProducts,
        tripIds: pickedTrips,
      });
      setSummary(`ลบรูปสำเร็จ ${result.data.deletedFiles} ไฟล์ จากสินค้า ${result.data.products} รายการ และทริป ${result.data.trips} รอบ`);
      setConfirming(false);
      await loadList(true);
    } catch (cause) {
      setError(messageOf(cause));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  function toggleAll(on: boolean) {
    setPickedProducts(on ? products.map((row) => row.id) : []);
    setPickedTrips(on ? trips.map((row) => row.id) : []);
  }

  const rows = products.length + trips.length;

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">จัดการพื้นที่จัดเก็บ</h1>
        <p className="mt-1 text-sm text-stone-600">สินค้าและทริปที่ขายสำเร็จหรือยกเลิกเกินจำนวนวันที่กำหนด และยังมีรูปค้างอยู่</p>
      </div>
      <p className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">
        ระบบจะไม่ลบสลิปโอนเงินและเอกสารยืนยันตัวตนเพื่อเก็บไว้เป็นหลักฐานทางบัญชี
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">
          จำนวนวันขั้นต่ำ
          <input
            type="number"
            min={testMode ? 0 : 30}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            className="mt-1 block w-32 rounded-xl border border-stone-200 px-3 py-2"
          />
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={testMode} onChange={(event) => setTestMode(event.target.checked)} />
          โหมดทดสอบสำหรับตรวจดูรายการ
        </label>
        <button type="button" onClick={() => void loadList()} disabled={busy} className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? 'กำลังตรวจ…' : 'ตรวจรายการ'}
        </button>
      </div>
      {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {summary ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{summary}</p> : null}
      <p className="text-sm text-stone-700">รูปที่จะลบจากรายการที่เลือก: {fileCount} ไฟล์</p>
      <div className="overflow-x-auto rounded-2xl border border-stone-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-stone-50 text-stone-600">
            <tr>
              <th className="px-3 py-2">
                <input type="checkbox" checked={rows > 0 && pickedProducts.length + pickedTrips.length === rows} onChange={(event) => toggleAll(event.target.checked)} />
              </th>
              <th className="px-3 py-2">ประเภท</th>
              <th className="px-3 py-2">รายการ</th>
              <th className="px-3 py-2">สถานะ</th>
              <th className="px-3 py-2">อายุ (วัน)</th>
              <th className="px-3 py-2">จำนวนไฟล์</th>
            </tr>
          </thead>
          <tbody>
            {products.map((row) => (
              <tr key={`product-${row.id}`} className="border-t border-stone-100">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={pickedProducts.includes(row.id)}
                    onChange={() => setPickedProducts((current) => (current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]))}
                  />
                </td>
                <td className="px-3 py-2">สินค้า</td>
                <td className="px-3 py-2">{row.title}</td>
                <td className="px-3 py-2">{row.status}{row.orderStatus ? ` / ${row.orderStatus}` : ''}</td>
                <td className="px-3 py-2">{ageDays(row.anchorAt)}</td>
                <td className="px-3 py-2">{row.fileCount}</td>
              </tr>
            ))}
            {trips.map((row) => (
              <tr key={`trip-${row.id}`} className="border-t border-stone-100">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={pickedTrips.includes(row.id)}
                    onChange={() => setPickedTrips((current) => (current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]))}
                  />
                </td>
                <td className="px-3 py-2">ทริป</td>
                <td className="px-3 py-2">{row.tripDate || row.id}</td>
                <td className="px-3 py-2">{row.status}</td>
                <td className="px-3 py-2">{ageDays(row.anchorAt)}</td>
                <td className="px-3 py-2">{row.fileCount}</td>
              </tr>
            ))}
            {rows === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-stone-500">ยังไม่ได้ตรวจ หรือไม่มีรายการที่เข้าเกณฑ์</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        disabled={busy || fileCount === 0}
        onClick={() => setConfirming(true)}
        className="rounded-xl bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
      >
        ลบรูปที่เลือกทั้งหมด
      </button>
      {confirming ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="max-w-md space-y-3 rounded-2xl bg-white p-6">
            <h2 className="text-lg font-bold">ยืนยันการลบรูป</h2>
            <p>จะลบรูป {fileCount} ไฟล์จากรายการที่เลือก ข้อมูลตัวหนังสือ ประวัติออเดอร์ และบัญชียังอยู่ครบ</p>
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-950">
              ระบบจะไม่ลบสลิปโอนเงินและเอกสารยืนยันตัวตนเพื่อเก็บไว้เป็นหลักฐานทางบัญชี
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void purge()} className="rounded-xl bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
                {busy ? 'กำลังลบ…' : 'ยืนยันลบ'}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className="rounded-xl border px-4 py-2 font-semibold">ยกเลิก</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
