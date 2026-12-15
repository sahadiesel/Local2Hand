import { inspectText } from './contentFilter';
import { bangkokDateKey } from './payoutPolicy';
import { roundThb } from './pricing';
import { EXPENSE_CATEGORIES, HQ_COST_BRANCH_ID, type ExpenseCategory } from '../types/schema';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const BRANCH_SLUG = /^[a-z][a-z0-9-]{1,40}$/;
const BUCKET = /^gs:\/\/[a-z0-9][a-z0-9._-]{2,220}$/i;

export const EXPENSE_CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  EV_ELECTRICITY: 'ค่าไฟรถ EV',
  DRIVER_WAGE: 'ค่าจ้างคนขับ',
  SLIPOK_API: 'ค่า SlipOK',
  MARKETING: 'การตลาด',
  RENT_UTILITIES: 'ค่าเช่าและสาธารณูปโภค',
  OTHER: 'อื่นๆ',
};

export interface MonthlyExpenseDraft {
  month: string;
  branchId: string;
  category: ExpenseCategory;
  title: string;
  amount: number;
  note: string | null;
}

export function readMonthlyExpenseDraft(input: {
  month: unknown;
  branchId: unknown;
  category: unknown;
  title: unknown;
  amount: unknown;
  note: unknown;
}): { ok: true; draft: MonthlyExpenseDraft } | { ok: false; message: string } {
  if (typeof input.month !== 'string' || !MONTH.test(input.month)) {
    return { ok: false, message: 'ระบุเดือนเป็น YYYY-MM' };
  }
  if (input.branchId !== HQ_COST_BRANCH_ID && (typeof input.branchId !== 'string' || !BRANCH_SLUG.test(input.branchId))) {
    return { ok: false, message: 'ระบุสาขา หรือ HQ สำหรับค่าใช้จ่ายส่วนกลาง' };
  }
  if (typeof input.category !== 'string' || !(EXPENSE_CATEGORIES as readonly string[]).includes(input.category)) {
    return { ok: false, message: 'หมวดค่าใช้จ่ายไม่ถูกต้อง' };
  }
  if (typeof input.title !== 'string' || input.title.trim().length < 2 || input.title.trim().length > 120) {
    return { ok: false, message: 'รายละเอียดต้องมี 2 ถึง 120 ตัวอักษร' };
  }
  if (!inspectText(input.title).allowed) return { ok: false, message: 'ห้ามใส่เบอร์โทรหรือไลน์ในรายละเอียด' };
  if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || !(input.amount > 0)) {
    return { ok: false, message: 'จำนวนเงินต้องมากกว่า 0' };
  }
  let note: string | null = null;
  if (typeof input.note === 'string' && input.note.trim()) {
    note = input.note.trim();
    if (note.length > 300) return { ok: false, message: 'บันทึกยาวเกิน 300 ตัวอักษร' };
    if (!inspectText(note).allowed) return { ok: false, message: 'ห้ามใส่เบอร์โทรหรือไลน์ในบันทึก' };
  }
  return {
    ok: true,
    draft: {
      month: input.month,
      branchId: input.branchId,
      category: input.category as ExpenseCategory,
      title: input.title.trim(),
      amount: roundThb(input.amount),
      note,
    },
  };
}

export interface PnlRevenueFact {
  type: string;
  amount: number;
  branchId: string | null;
  createdAt: string;
}

export interface PnlExpenseFact {
  month: string;
  branchId: string;
  category: string;
  amount: number;
}

export interface MonthlyPnl {
  month: string;
  revenue: number;
  expenses: number;
  net: number;
  revenueByBranch: { branchId: string; amount: number }[];
  expensesByBranch: { branchId: string; amount: number }[];
  expensesByCategory: { category: string; amount: number }[];
}

function addAmount(map: Map<string, number>, key: string, amount: number): void {
  map.set(key, roundThb((map.get(key) ?? 0) + amount));
}

function rowsOf(map: Map<string, number>, keyName: 'branchId' | 'category'): { branchId: string; amount: number }[] | { category: string; amount: number }[] {
  return [...map.entries()]
    .map(([key, amount]) => ({ [keyName]: key, amount }))
    .sort((left, right) => right.amount - left.amount) as { branchId: string; amount: number }[];
}

/** Platform revenue is booked `COMPANY_REVENUE` in the Bangkok month, minus recorded costs. */
export function summarizeMonth(month: string, ledger: readonly PnlRevenueFact[], expenses: readonly PnlExpenseFact[]): MonthlyPnl {
  const revenueByBranch = new Map<string, number>();
  const expensesByBranch = new Map<string, number>();
  const expensesByCategory = new Map<string, number>();
  for (const line of ledger) {
    if (line.type !== 'COMPANY_REVENUE' || !(line.amount > 0)) continue;
    const key = bangkokDateKey(line.createdAt);
    if (!key || key.slice(0, 7) !== month) continue;
    addAmount(revenueByBranch, line.branchId || 'UNASSIGNED', line.amount);
  }
  for (const expense of expenses) {
    if (expense.month !== month || !(expense.amount > 0)) continue;
    addAmount(expensesByBranch, expense.branchId, expense.amount);
    addAmount(expensesByCategory, expense.category, expense.amount);
  }
  const revenue = roundThb([...revenueByBranch.values()].reduce((sum, amount) => sum + amount, 0));
  const expenseTotal = roundThb([...expensesByBranch.values()].reduce((sum, amount) => sum + amount, 0));
  return {
    month,
    revenue,
    expenses: expenseTotal,
    net: roundThb(revenue - expenseTotal),
    revenueByBranch: rowsOf(revenueByBranch, 'branchId') as { branchId: string; amount: number }[],
    expensesByBranch: rowsOf(expensesByBranch, 'branchId') as { branchId: string; amount: number }[],
    expensesByCategory: rowsOf(expensesByCategory, 'category') as { category: string; amount: number }[],
  };
}

/** Empty or whitespace means the scheduled job must skip the export. */
export function backupBucketDecision(raw: string | undefined): { ok: true; bucketUri: string } | { ok: false; message: string } {
  const value = (raw ?? '').trim();
  if (!value) return { ok: false, message: 'BACKUP_BUCKET_URI is not set' };
  if (!BUCKET.test(value)) return { ok: false, message: 'BACKUP_BUCKET_URI must be a gs:// bucket' };
  return { ok: true, bucketUri: value.replace(/\/+$/, '') };
}

export function firestoreBackupPrefix(bucketUri: string, now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `${bucketUri.replace(/\/+$/, '')}/firestore/${stamp}`;
}
