import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  bangkokDateKey,
  collectionNames,
  ledgerCsv,
  type LedgerCsvRow,
  type Receipt,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions } from '../firebase';
import { BranchMark, useHqBranch } from '../hqBranch';
import { baht } from '../lib/labels';
import { downloadBytes, loadThaiFont, renderReceiptPdf } from '../lib/receiptPdf';

interface DayRow {
  date: string;
  systemPayIn: number;
  kshopReported: number;
  difference: number;
  note: string | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readDay(data: Record<string, unknown>): DayRow | null {
  if (typeof data.date !== 'string' || typeof data.systemPayIn !== 'number') return null;
  return {
    date: data.date,
    systemPayIn: data.systemPayIn,
    kshopReported: typeof data.kshopReported === 'number' ? data.kshopReported : 0,
    difference: typeof data.difference === 'number' ? data.difference : 0,
    note: typeof data.note === 'string' ? data.note : null,
  };
}

function readReceipt(data: Record<string, unknown>): Receipt | null {
  const kind = data.kind;
  const snapshot = data.issuerSnapshot;
  if (typeof data.number !== 'string' || typeof data.orderId !== 'string' || typeof data.targetUid !== 'string') return null;
  if (kind !== 'SELLER_COMMISSION' && kind !== 'BUYER_DELIVERY' && kind !== 'SELLER_RETURN_DELIVERY' && kind !== 'ORDER_SUMMARY') return null;
  if (!snapshot || typeof snapshot !== 'object') return null;
  const issuer = snapshot as Record<string, unknown>;
  const lines = Array.isArray(data.lines)
    ? data.lines.flatMap((line) => {
        if (!line || typeof line !== 'object') return [];
        const row = line as { label?: unknown; amount?: unknown };
        if (typeof row.label !== 'string' || typeof row.amount !== 'number') return [];
        return [{ label: row.label, amount: row.amount }];
      })
    : [];
  return {
    number: data.number,
    kind,
    orderId: data.orderId,
    targetUid: data.targetUid,
    lines,
    total: typeof data.total === 'number' ? data.total : 0,
    issuerSnapshot: {
      name: typeof issuer.name === 'string' ? issuer.name : 'Local2Hand',
      address: typeof issuer.address === 'string' ? issuer.address : '',
      phone: typeof issuer.phone === 'string' ? issuer.phone : '',
      taxId: typeof issuer.taxId === 'string' ? issuer.taxId : '',
      footerNote: typeof issuer.footerNote === 'string' ? issuer.footerNote : '',
    },
    batchId: typeof data.batchId === 'string' ? data.batchId : null,
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  };
}

function messageOf(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

export function ReconciliationPage() {
  const { pricing } = useAdminAuth();
  const { branchName } = useHqBranch();
  const today = bangkokDateKey(new Date().toISOString()) ?? '';
  const [date, setDate] = useState(today);
  const [reported, setReported] = useState('');
  const [note, setNote] = useState('');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [saved, setSaved] = useState<DayRow | null>(null);
  const [ledger, setLedger] = useState<LedgerCsvRow[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db || !date) return undefined;
    return onSnapshot(doc(db, collectionNames.kshopReconciliations, date), (snap) => {
      setSaved(snap.exists() ? readDay(snap.data()) : null);
    });
  }, [date]);

  useEffect(() => {
    if (!db) return undefined;
    const stopLedger = onSnapshot(collection(db, collectionNames.ledgerEntries), (snap) => {
      setLedger(snap.docs.flatMap((item) => {
        const data = item.data();
        if (typeof data.createdAt !== 'string' || typeof data.orderId !== 'string' || typeof data.amount !== 'number') return [];
        return [{
          createdAt: data.createdAt,
          orderId: data.orderId,
          branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
          type: text(data.type),
          amount: data.amount,
          status: text(data.status),
          buyerId: text(data.buyerId),
          sellerId: text(data.sellerId),
          transRef: text(data.transRef),
        }];
      }));
    });
    const stopReceipts = onSnapshot(collection(db, collectionNames.receipts), (snap) => {
      setReceipts(snap.docs.flatMap((item) => {
        const row = readReceipt(item.data());
        return row ? [row] : [];
      }));
    });
    return () => {
      stopLedger();
      stopReceipts();
    };
  }, []);

  async function reconcile() {
    if (!functions || !pricing) return;
    const kshopReported = Number(reported);
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'reconcileKShopDay');
      const result = await call({ date, kshopReported, note });
      const data = result.data as { systemPayIn?: number; difference?: number };
      setMessage(`ระบบ ${baht(data.systemPayIn ?? 0)} · ส่วนต่าง ${baht(data.difference ?? 0)}`);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    const rows = ledger
      .filter((row) => (bangkokDateKey(row.createdAt) ?? '').startsWith(month))
      .map((row) => ({ ...row, branchName: branchName(row.branchId) }));
    const csv = ledgerCsv(rows);
    downloadBytes(new TextEncoder().encode(csv), `local2hand-ledger-${month}.csv`, 'text/csv;charset=utf-8');
  }

  async function downloadReceipt(receipt: Receipt) {
    setBusy(true);
    setError('');
    try {
      const bytes = await renderReceiptPdf(await loadThaiFont(), receipt);
      downloadBytes(bytes, `${receipt.number}.pdf`, 'application/pdf');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">กระทบยอด K SHOP & ใบเสร็จ (Reconciliation & Receipts)</h1>
        <p className="mt-1 text-sm text-stone-600">เทียบยอดสลิปที่ตรวจผ่านในระบบกับยอดปิดวันของ K SHOP</p>
      </div>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
        <label className="text-sm font-semibold">
          วันที่ (เวลาไทย)
          <input type="date" className="mt-1 w-full rounded-xl border px-3 py-2" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="text-sm font-semibold">
          ยอดปิดวันจาก K SHOP (บาท)
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={reported} onChange={(event) => setReported(event.target.value)} />
        </label>
        <label className="text-sm font-semibold sm:col-span-2">
          บันทึก
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
        <button type="button" disabled={!pricing || busy} onClick={() => void reconcile()} className="rounded-xl bg-pine px-4 py-3 font-bold text-white disabled:opacity-50 sm:col-span-2">
          บันทึกกระทบยอด
        </button>
        {saved ? (
          <div className="sm:col-span-2 text-sm">
            <p>ยอดระบบ {baht(saved.systemPayIn)}</p>
            <p>ยอด K SHOP {baht(saved.kshopReported)}</p>
            <p className="font-bold">ส่วนต่าง {baht(saved.difference)}</p>
            {saved.note ? <p>{saved.note}</p> : null}
          </div>
        ) : <p className="text-sm text-stone-500 sm:col-span-2">วันนี้ยังไม่บันทึก</p>}
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="font-bold">Export CSV รายงานบัญชีรายเดือน</h2>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm font-semibold">
            เดือน
            <input type="month" className="mt-1 block rounded-xl border px-3 py-2" value={month} onChange={(event) => setMonth(event.target.value)} />
          </label>
          <button type="button" onClick={exportCsv} className="rounded-xl border px-4 py-2 text-sm font-bold">ดาวน์โหลด CSV</button>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-bold">ใบเสร็จ</h2>
        {receipts.length === 0 ? <p className="text-sm text-stone-600">ยังไม่มีใบเสร็จ</p> : null}
        {receipts.map((receipt) => (
          <div key={receipt.number} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm">
            <div>
              <p className="font-bold">{receipt.number}</p>
              <p className="mt-1"><BranchMark branchId={receipt.branchId} /></p>
              <p className="text-sm text-stone-600">{receipt.kind} · {receipt.issuerSnapshot.name} · {baht(receipt.total)}</p>
            </div>
            <button type="button" disabled={busy} onClick={() => void downloadReceipt(receipt)} className="rounded-xl bg-pine px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              ดาวน์โหลด PDF
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
