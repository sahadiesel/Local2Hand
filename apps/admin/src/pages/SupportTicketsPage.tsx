import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_STATUS_LABEL,
  collectionNames,
  readSupportTicket,
  type SupportReplyStatus,
  type SupportTicket,
  type SupportTicketStatus,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions } from '../firebase';
import { BranchMark, useHqBranch, useOperationalBranch } from '../hqBranch';

type TicketFilter = 'ALL' | SupportTicketStatus;
type TicketRow = SupportTicket & { id: string };

const FILTERS: { id: TicketFilter; label: string }[] = [
  { id: 'ALL', label: 'ทั้งหมด' },
  { id: 'OPEN', label: 'รอดำเนินการ' },
  { id: 'IN_PROGRESS', label: 'กำลังดำเนินการ' },
  { id: 'RESOLVED', label: 'ปิดแล้ว' },
];

function whenText(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
}

export function SupportTicketsPage() {
  const { pricing, branchScope } = useAdminAuth();
  const operational = useOperationalBranch();
  const { branchName } = useHqBranch();
  const canReply = pricing || Boolean(branchScope);
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [filter, setFilter] = useState<TicketFilter>('OPEN');
  const [openId, setOpenId] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db || !canReply || operational === '') return undefined;
    const listed = operational
      ? query(collection(db, collectionNames.supportTickets), where('branchId', '==', operational))
      : collection(db, collectionNames.supportTickets);
    return onSnapshot(listed, (snap) => {
      const next = snap.docs.flatMap((item) => {
        const row = readSupportTicket(item.data());
        return row ? [{ ...row, id: item.id }] : [];
      });
      next.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      setRows(next);
    }, (cause) => setError(cause.message));
  }, [operational, canReply]);

  const visible = rows.filter((item) => filter === 'ALL' || item.status === filter);
  const selected = rows.find((item) => item.id === openId) ?? null;

  function choose(row: TicketRow) {
    setOpenId(row.id);
    setReply(row.adminReply ?? '');
    setError('');
    setMessage('');
  }

  async function send(status: SupportReplyStatus) {
    if (!functions || !selected) return;
    const text = reply.trim();
    if (text.length < 2) {
      setError('พิมพ์คำตอบอย่างน้อย 2 ตัวอักษร');
      setMessage('');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'replySupportTicket');
      await call({ ticketId: selected.id, adminReply: text, status });
      setMessage(status === 'RESOLVED' ? 'ปิดเคสแล้ว' : 'บันทึกคำตอบแล้ว');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ตอบกลับไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  if (operational === '') {
    return (
      <section className="space-y-3">
        <h1 className="text-2xl font-bold">ข้อความติดต่อจากลูกค้า (Support Tickets)</h1>
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p>
      </section>
    );
  }

  if (!canReply) {
    return (
      <section className="space-y-3">
        <h1 className="text-2xl font-bold">ข้อความติดต่อจากลูกค้า (Support Tickets)</h1>
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">เฉพาะแอดมินที่เปิดอ่านและตอบข้อความติดต่อจากลูกค้า</p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">ข้อความติดต่อจากลูกค้า (Support Tickets)</h1>
        <p className="mt-1 text-sm text-stone-600">
          {operational ? `ข้อความในสาขา ${branchName(operational)}` : 'กรองตามสถานะ เปิดดูรูปแนบและเลขออเดอร์ แล้วพิมพ์ตอบหรือปิดเคส'}
        </p>
      </div>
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
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}
      {visible.length === 0 ? <p className="rounded-2xl bg-white p-6 text-stone-500">ไม่มีข้อความในสถานะนี้</p> : null}
      <div className="grid gap-4">
        {visible.map((item) => {
          const open = item.id === openId;
          return (
            <article key={item.id} className="rounded-2xl bg-white p-4 shadow-sm">
              <button type="button" onClick={() => choose(item)} className="w-full text-left">
                <p className="text-xs font-bold text-pine">{SUPPORT_STATUS_LABEL[item.status]} · {SUPPORT_CATEGORY_LABEL[item.category]}</p>
                <h2 className="text-lg font-bold">{item.subject}</h2>
                <p className="mt-1"><BranchMark branchId={item.branchId} /></p>
                <p className="text-sm text-stone-600">{whenText(item.createdAt)}{item.orderId ? ` · ออเดอร์ ${item.orderId}` : ''}</p>
              </button>
              {open ? (
                <div className="mt-3 space-y-3">
                  <p className="whitespace-pre-wrap text-sm">{item.message}</p>
                  {item.attachmentUrls.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {item.attachmentUrls.map((url) => (
                        <a key={url} href={url} target="_blank" rel="noreferrer">
                          <img src={url} alt="" className="h-40 w-full rounded-xl object-cover" />
                        </a>
                      ))}
                    </div>
                  ) : <p className="text-sm text-stone-500">ไม่มีรูปแนบ</p>}
                  {item.adminReply ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">คำตอบล่าสุด: {item.adminReply}</p> : null}
                  <label className="block text-sm font-semibold">
                    ตอบกลับ
                    <textarea className="mt-1 w-full rounded-xl border px-3 py-2" rows={3} value={reply} onChange={(event) => setReply(event.target.value)} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => void send('IN_PROGRESS')} className="rounded-xl bg-stone-800 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">บันทึกเป็นกำลังดำเนินการ</button>
                    <button type="button" disabled={busy} onClick={() => void send('RESOLVED')} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white disabled:opacity-50">ปิดเคส</button>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
