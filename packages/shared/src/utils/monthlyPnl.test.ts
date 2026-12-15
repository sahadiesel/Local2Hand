import { describe, expect, it } from 'vitest';
import { backupBucketDecision, firestoreBackupPrefix, readMonthlyExpenseDraft, summarizeMonth } from './monthlyPnl';

describe('monthly profit and loss', () => {
  it('sums company revenue for the Bangkok month and subtracts HQ and branch costs', () => {
    const report = summarizeMonth('2026-12', [
      { type: 'COMPANY_REVENUE', amount: 1000, branchId: 'hatyai', createdAt: '2026-12-13T10:00:00.000Z' },
      { type: 'COMPANY_REVENUE', amount: 200, branchId: 'yala', createdAt: '2026-12-31T16:30:00.000Z' },
      { type: 'COMPANY_REVENUE', amount: 0, branchId: 'hatyai', createdAt: '2026-12-13T10:00:00.000Z' },
      { type: 'PAY_OUT', amount: 900, branchId: 'hatyai', createdAt: '2026-12-20T00:00:00.000Z' },
      { type: 'COMPANY_REVENUE', amount: 50, branchId: 'hatyai', createdAt: '2026-11-15T02:00:00.000Z' },
    ], [
      { month: '2026-12', branchId: 'HQ', category: 'RENT_UTILITIES', amount: 100 },
      { month: '2026-12', branchId: 'hatyai', category: 'EV_ELECTRICITY', amount: 50 },
      { month: '2026-11', branchId: 'HQ', category: 'MARKETING', amount: 999 },
    ]);
    expect(report.revenue).toBe(1200);
    expect(report.expenses).toBe(150);
    expect(report.net).toBe(1050);
    expect(report.revenueByBranch).toEqual([
      { branchId: 'hatyai', amount: 1000 },
      { branchId: 'yala', amount: 200 },
    ]);
    expect(report.expensesByCategory).toEqual([
      { category: 'RENT_UTILITIES', amount: 100 },
      { category: 'EV_ELECTRICITY', amount: 50 },
    ]);
  });

  it('rejects a non-positive amount and accepts a head-office cost', () => {
    expect(readMonthlyExpenseDraft({
      month: '2026-12',
      branchId: 'HQ',
      category: 'SLIPOK_API',
      title: 'ค่าตรวจสลิป',
      amount: 0,
      note: '',
    }).ok).toBe(false);
    const draft = readMonthlyExpenseDraft({
      month: '2026-12',
      branchId: 'hatyai',
      category: 'DRIVER_WAGE',
      title: 'ค่าจ้างคนขับหาดใหญ่',
      amount: 1500.5,
      note: null,
    });
    expect(draft.ok).toBe(true);
    if (draft.ok) expect(draft.draft.amount).toBe(1500.5);
  });
});

describe('firestore backup bucket', () => {
  it('skips an empty bucket and builds a prefix when one is configured', () => {
    expect(backupBucketDecision(undefined)).toEqual({ ok: false, message: 'BACKUP_BUCKET_URI is not set' });
    expect(backupBucketDecision('   ').ok).toBe(false);
    expect(backupBucketDecision('gs://local2hand-131269-backups')).toEqual({
      ok: true,
      bucketUri: 'gs://local2hand-131269-backups',
    });
    expect(firestoreBackupPrefix('gs://local2hand-131269-backups', new Date('2026-12-14T20:00:00.000Z')))
      .toBe('gs://local2hand-131269-backups/firestore/2026-12-14T20-00-00-000Z');
  });
});
