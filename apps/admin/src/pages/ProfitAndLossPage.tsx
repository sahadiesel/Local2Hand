import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  bangkokYearMonth,
  collectionNames,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABEL,
  HQ_COST_BRANCH_ID,
  summarizeMonth,
  type ExpenseCategory,
  type PnlExpenseFact,
  type PnlRevenueFact,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions } from '../firebase';
import { useHqBranch } from '../hqBranch';

interface ExpenseRow extends PnlExpenseFact {
  id: string;
  title: string;
  note: string | null;
  createdAt: string;
}

interface BackupRow {
  id: string;
  status: string;
  outputUriPrefix: string | null;
  triggeredBy: string;
  errorMessage: string | null;
  createdAt: string;
}

function currentMonth(): string {
  const raw = bangkokYearMonth(Date.now());
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function baht(amount: number): string {
  return new Intl.NumberFormat('th-TH', {
    style: 'currency',
    currency: 'THB',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function messageOf(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function ProfitAndLossPage() {
  const { pricing } = useAdminAuth();
  const { branches, branchName } = useHqBranch();
  const [month, setMonth] = useState(currentMonth);
  const [ledger, setLedger] = useState<PnlRevenueFact[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [backups, setBackups] = useState<BackupRow[]>([]);
  const [category, setCategory] = useState<ExpenseCategory>('OTHER');
  const [branchId, setBranchId] = useState(HQ_COST_BRANCH_ID);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!db || !pricing) return undefined;
    return onSnapshot(collection(db, collectionNames.ledgerEntries), (snap) => {
      setLedger(snap.docs.map((item) => ({
        type: text(item.get('type')),
        amount: typeof item.get('amount') === 'number' ? item.get('amount') as number : 0,
        branchId: typeof item.get('branchId') === 'string' ? item.get('branchId') as string : null,
        createdAt: text(item.get('createdAt')),
      })));
    });
  }, [pricing]);

  useEffect(() => {
    if (!db || !pricing) return undefined;
    const listed = query(collection(db, collectionNames.monthlyExpenses), where('month', '==', month));
    return onSnapshot(listed, (snap) => {
      const rows = snap.docs.map((item): ExpenseRow => ({
        id: item.id,
        month: text(item.get('month')),
        branchId: text(item.get('branchId')),
        category: text(item.get('category')),
        amount: typeof item.get('amount') === 'number' ? item.get('amount') as number : 0,
        title: text(item.get('title')),
        note: typeof item.get('note') === 'string' && item.get('note') ? item.get('note') as string : null,
        createdAt: text(item.get('createdAt')),
      }));
      rows.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      setExpenses(rows);
    });
  }, [pricing, month]);

  useEffect(() => {
    if (!db || !pricing) return undefined;
    const listed = query(collection(db, collectionNames.systemBackups), orderBy('createdAt', 'desc'), limit(20));
    return onSnapshot(listed, (snap) => {
      setBackups(snap.docs.map((item) => ({
        id: item.id,
        status: text(item.get('status')),
        outputUriPrefix: typeof item.get('outputUriPrefix') === 'string' ? item.get('outputUriPrefix') as string : null,
        triggeredBy: text(item.get('triggeredBy')),
        errorMessage: typeof item.get('errorMessage') === 'string' ? item.get('errorMessage') as string : null,
        createdAt: text(item.get('createdAt')),
      })));
    }, () => setBackups([]));
  }, [pricing]);

  const report = useMemo(() => summarizeMonth(month, ledger, expenses), [month, ledger, expenses]);

  function placeName(id: string): string {
    if (id === HQ_COST_BRANCH_ID) return 'สำนักงานใหญ่ (HQ)';
    if (id === 'UNASSIGNED') return 'ยังไม่ระบุสาขา';
    return branchName(id);
  }

  async function createExpense(event: FormEvent) {
    event.preventDefault();
    if (!functions || !pricing) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'createMonthlyExpense');
      await call({
        month,
        branchId,
        category,
        title,
        amount: Number(amount),
        note,
      });
      setTitle('');
      setAmount('');
      setNote('');
      setMessage('บันทึกต้นทุนแล้ว');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function removeExpense(expenseId: string) {
    if (!functions || !pricing) return;
    if (!window.confirm('ลบรายการต้นทุนนี้?')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'deleteMonthlyExpense');
      await call({ expenseId });
      setMessage('ลบต้นทุนแล้ว');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function backupNow() {
    if (!functions || !pricing) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable<Record<string, never>, { skipped: boolean; reason?: string; status?: string }>(functions, 'runFirestoreBackupNow');
      const result = await call({});
      if (result.data.skipped) setMessage(result.data.reason ?? 'ระบบข้ามการสำรองข้อมูล');
      else if (result.data.status === 'FAILED') setError('เริ่มสำรองข้อมูลไม่สำเร็จ ดูประวัติด้านล่าง');
      else setMessage('เริ่มสำรองข้อมูลแล้ว ไฟล์จะไปที่ถังที่ตั้งไว้');
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-pine">รายงานสรุปกำไรขาดทุนรายเดือน</h1>
          <p className="mt-1 text-sm text-stone-600">รายได้คือค่าคอมมิชชันที่บันทึกในเดือนนี้ของทุกสาขา หักต้นทุนที่สำนักงานใหญ่บันทึก</p>
        </div>
        <label className="text-sm font-semibold">
          เดือน
          <input
            type="month"
            className="ml-2 rounded-xl border px-3 py-2"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </label>
      </div>

      {error ? <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message}</p> : null}

      <div className="grid gap-3 md:grid-cols-3">
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">รายได้แพลตฟอร์ม</p>
          <p className="mt-1 text-2xl font-bold">{baht(report.revenue)}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">ต้นทุน</p>
          <p className="mt-1 text-2xl font-bold">{baht(report.expenses)}</p>
        </article>
        <article className="rounded-2xl bg-white p-4 shadow-sm">
          <p className="text-sm text-stone-500">กำไรสุทธิ</p>
          <p className={`mt-1 text-2xl font-bold ${report.net < 0 ? 'text-red-700' : 'text-pine'}`}>{baht(report.net)}</p>
        </article>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Breakdown title="รายได้ตามสาขา" rows={report.revenueByBranch} label={placeName} />
        <Breakdown title="ต้นทุนตามสาขา" rows={report.expensesByBranch} label={placeName} />
        <Breakdown
          title="ต้นทุนตามหมวด"
          rows={report.expensesByCategory.map((row) => ({ branchId: row.category, amount: row.amount }))}
          label={(id) => EXPENSE_CATEGORY_LABEL[id as ExpenseCategory] ?? id}
        />
      </div>

      <form onSubmit={(event) => void createExpense(event)} className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="font-bold">บันทึกต้นทุน</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-sm font-semibold">
            สาขา
            <select className="mt-1 w-full rounded-xl border px-3 py-2" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
              <option value={HQ_COST_BRANCH_ID}>สำนักงานใหญ่ (HQ)</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-semibold">
            หมวด
            <select className="mt-1 w-full rounded-xl border px-3 py-2" value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)}>
              {EXPENSE_CATEGORIES.map((item) => (
                <option key={item} value={item}>{EXPENSE_CATEGORY_LABEL[item]}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-semibold">
            รายละเอียด
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={title} onChange={(event) => setTitle(event.target.value)} required />
          </label>
          <label className="text-sm font-semibold">
            จำนวนเงิน
            <input className="mt-1 w-full rounded-xl border px-3 py-2" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </label>
          <label className="text-sm font-semibold md:col-span-2">
            บันทึก
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        </div>
        <button type="submit" disabled={busy} className="rounded-xl bg-pine px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
          บันทึกต้นทุน
        </button>
      </form>

      <section className="overflow-x-auto rounded-2xl bg-white shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-stone-50 text-stone-600">
            <tr>
              <th className="px-4 py-3">รายละเอียด</th>
              <th className="px-4 py-3">สาขา</th>
              <th className="px-4 py-3">หมวด</th>
              <th className="px-4 py-3">จำนวน</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {expenses.length === 0 ? (
              <tr><td className="px-4 py-6 text-stone-500" colSpan={5}>ยังไม่มีต้นทุนในเดือนนี้</td></tr>
            ) : expenses.map((row) => (
              <tr key={row.id} className="border-t">
                <td className="px-4 py-3">
                  <p className="font-semibold">{row.title}</p>
                  {row.note ? <p className="text-stone-500">{row.note}</p> : null}
                </td>
                <td className="px-4 py-3">{placeName(row.branchId)}</td>
                <td className="px-4 py-3">{EXPENSE_CATEGORY_LABEL[row.category as ExpenseCategory] ?? row.category}</td>
                <td className="px-4 py-3">{baht(row.amount)}</td>
                <td className="px-4 py-3 text-right">
                  <button type="button" disabled={busy} onClick={() => void removeExpense(row.id)} className="font-semibold text-red-700">
                    ลบ
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">ประวัติสำรองฐานข้อมูล</h2>
          <button type="button" disabled={busy} onClick={() => void backupNow()} className="rounded-xl border border-pine px-4 py-2 text-sm font-semibold text-pine disabled:opacity-60">
            สำรองข้อมูลตอนนี้
          </button>
        </div>
        {backups.length === 0 ? <p className="text-sm text-stone-500">ยังไม่มีประวัติสำรองข้อมูล</p> : (
          <ul className="space-y-2 text-sm">
            {backups.map((row) => (
              <li key={row.id} className="rounded-xl bg-stone-50 px-3 py-2">
                <p className="font-semibold">
                  {row.status === 'SUCCESS' ? 'สำเร็จ' : 'ไม่สำเร็จ'}
                  {' · '}
                  {row.triggeredBy === 'MANUAL' ? 'กดเอง' : 'ตามเวลา'}
                  {' · '}
                  {row.createdAt ? new Date(row.createdAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '—'}
                </p>
                {row.outputUriPrefix ? <p className="break-all text-stone-600">{row.outputUriPrefix}</p> : null}
                {row.errorMessage ? <p className="text-red-700">{row.errorMessage}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Breakdown({
  title,
  rows,
  label,
}: {
  title: string;
  rows: { branchId: string; amount: number }[];
  label: (id: string) => string;
}) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <h2 className="font-bold">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-sm text-stone-500">ไม่มีรายการ</p> : (
        <ul className="mt-2 space-y-1 text-sm">
          {rows.map((row) => (
            <li key={row.branchId} className="flex justify-between gap-3">
              <span>{label(row.branchId)}</span>
              <span className="font-semibold">{baht(row.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
