import { useEffect, useMemo, useRef, useState } from 'react';
import { arrayUnion, collection, deleteDoc, doc, getDoc, onSnapshot, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  collectionNames,
  readPrivateProfile,
  type PrivateProfileRecord,
  type UserRole,
  type VerificationDocs,
  type VerificationReviewEvent,
  type VerificationStatus,
  scoreBranchScope,
  signupChannelLabel,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions, storage } from '../firebase';
import { BranchMark, useHqBranch, useOperationalBranch } from '../hqBranch';
import { ROLE_LABEL, formatBangkokDateTime, verificationLabel } from '../lib/labels';
import { seedMockUsers } from '../lib/seedUsers';

type Row = {
  id: string;
  displayName: string;
  roles: UserRole[];
  branchId: string | null;
  assignedBranchId: string | null;
  verificationStatus: VerificationStatus | null;
  verificationReviewedAt: string | null;
  verificationHistory: VerificationReviewEvent[];
};

type BranchChoice = { id: string; name: string };

type StatusTab = 'pending' | 'approved';
type RoleFilter = 'all' | 'buyer' | 'seller' | 'branch_admin' | 'driver';

const ROLE_FILTERS: { id: RoleFilter; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'buyer', label: ROLE_LABEL.buyer },
  { id: 'seller', label: ROLE_LABEL.seller },
  { id: 'branch_admin', label: ROLE_LABEL.branch_admin },
  { id: 'driver', label: ROLE_LABEL.driver },
];

const ALL_ROLES: UserRole[] = ['buyer', 'seller', 'driver', 'staff', 'admin', 'branch_admin'];
const MEMBER_ROLES: UserRole[] = ['buyer', 'seller', 'driver', 'branch_admin'];

function rolesForDecision(checked: readonly UserRole[], existing: readonly UserRole[]): UserRole[] {
  const next = MEMBER_ROLES.filter((role) => checked.includes(role));
  if (existing.includes('admin')) next.push('admin');
  if (existing.includes('staff')) next.push('staff');
  return next.length > 0 ? next : ['buyer'];
}

function toggleMemberRole(current: readonly UserRole[], role: UserRole, checked: boolean): UserRole[] {
  if (!checked) return current.filter((item) => item !== role);
  const withoutPair = role === 'driver'
    ? current.filter((item) => item !== 'branch_admin')
    : role === 'branch_admin'
      ? current.filter((item) => item !== 'driver')
      : current;
  return withoutPair.includes(role) ? [...withoutPair] : [...withoutPair, role];
}

function approvalIssue(desired: readonly UserRole[], detail: PrivateProfileRecord | null): string | null {
  if (desired.includes('driver') && desired.includes('branch_admin')) {
    return 'พนักงานส่งกับ admin สาขาต้องคนละบัญชี';
  }
  const nationalId = detail?.verificationDocs.nationalId ?? '';
  const license = detail?.verificationDocs.driverLicense ?? '';
  if (desired.includes('branch_admin') && !nationalId.startsWith('https://')) {
    return 'admin สาขาต้องมีรูปบัตรประชาชนแนบแล้ว';
  }
  if (desired.includes('driver') && !license.startsWith('https://')) {
    return 'พนักงานส่งต้องมีรูปใบขับขี่แนบแล้ว';
  }
  if (desired.includes('driver') && !nationalId.startsWith('https://')) {
    return 'พนักงานส่งต้องมีรูปบัตรประชาชนแนบแล้ว';
  }
  return null;
}
const DOC_LABEL: Record<keyof VerificationDocs, string> = {
  nationalId: 'บัตรประชาชน',
  driverLicense: 'ใบขับขี่',
  bankBook: 'หน้าสมุดบัญชี',
};

function MemberName({ displayName, fullName }: { displayName: string; fullName: string }) {
  const missing = displayName.trim().length === 0;
  return (
    <span>
      {missing ? <span className="font-normal text-stone-400">(ยังไม่ระบุชื่อแสดงผล)</span> : displayName.trim()}
      {fullName.trim() ? <span className="font-normal text-stone-500"> · {fullName.trim()}</span> : null}
    </span>
  );
}

function asRoles(value: unknown): UserRole[] {
  if (!Array.isArray(value)) return [];
  return value.filter((role): role is UserRole => ALL_ROLES.includes(role as UserRole));
}

function asStatus(value: unknown): VerificationStatus | null {
  if (value === 'PENDING' || value === 'APPROVED' || value === 'REJECTED' || value === 'SUSPENDED') return value;
  return null;
}

function asHistory(value: unknown): VerificationReviewEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const row = entry as { status?: unknown; at?: unknown; reason?: unknown };
    const status = asStatus(row.status);
    if (!status || typeof row.at !== 'string') return [];
    return [{
      status,
      at: row.at,
      reason: typeof row.reason === 'string' ? row.reason : null,
    }];
  });
}

function statusTone(status: VerificationStatus | null): string {
  if (status === 'APPROVED') return 'border-emerald-200 bg-emerald-50 text-emerald-900';
  if (status === 'PENDING') return 'border-amber-200 bg-amber-50 text-amber-950';
  if (status === 'REJECTED') return 'border-red-200 bg-red-50 text-red-900';
  if (status === 'SUSPENDED') return 'border-stone-300 bg-stone-100 text-stone-800';
  return 'border-stone-200 bg-stone-50 text-stone-600';
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
      <path
        fill="currentColor"
        d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM7 9h2v9H7V9zm-1 12h12a1 1 0 0 0 1-1V8H5v12a1 1 0 0 0 1 1z"
      />
    </svg>
  );
}

export function UsersPage() {
  const { pricing, branchScope } = useAdminAuth();
  const operational = useOperationalBranch();
  const { branchName } = useHqBranch();
  const [rows, setRows] = useState<Row[]>([]);
  const [statusTab, setStatusTab] = useState<StatusTab>('pending');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const openedTab = useRef(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const [detail, setDetail] = useState<PrivateProfileRecord | null>(null);
  const [roles, setRoles] = useState<UserRole[]>([]);
  const [branches, setBranches] = useState<BranchChoice[]>([]);
  const [postBranchId, setPostBranchId] = useState('');
  const [reason, setReason] = useState('');
  const [reasonNeeded, setReasonNeeded] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [fullNames, setFullNames] = useState<Record<string, string>>({});
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const noticeTimer = useRef<number | null>(null);

  function flash(message: string) {
    setNotice(message);
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3200);
  }

  useEffect(() => () => {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
  }, []);

  useEffect(() => {
    openedTab.current = false;
  }, [operational]);

  useEffect(() => {
    if (!db || operational === '') return undefined;
    const database = db;
    let ticket = 0;
    const listed = operational
      ? query(collection(database, collectionNames.users), where('branchId', '==', operational))
      : collection(database, collectionNames.users);
    return onSnapshot(listed, (snap) => {
      const current = ticket + 1;
      ticket = current;
      const next = snap.docs.map((item) => ({
        id: item.id,
        displayName: typeof item.get('displayName') === 'string' ? item.get('displayName') : '',
        roles: asRoles(item.get('roles')),
        branchId: typeof item.get('branchId') === 'string' && item.get('branchId') ? item.get('branchId') as string : null,
        assignedBranchId: typeof item.get('assignedBranchId') === 'string' ? item.get('assignedBranchId') as string : null,
        verificationStatus: asStatus(item.get('verificationStatus')),
        verificationReviewedAt: typeof item.get('verificationReviewedAt') === 'string'
          ? item.get('verificationReviewedAt') as string
          : null,
        verificationHistory: asHistory(item.get('verificationHistory')),
      }));
      setRows(next);
      if (!openedTab.current) {
        openedTab.current = true;
        setStatusTab(next.some((row) => row.verificationStatus !== 'APPROVED') ? 'pending' : 'approved');
      }
      void Promise.all(next.map(async (row) => {
        const privateSnap = await getDoc(doc(database, collectionNames.users, row.id, 'private', 'profile'));
        const fullName = privateSnap.get('fullName');
        return [row.id, typeof fullName === 'string' ? fullName : ''] as const;
      })).then((pairs) => {
        if (ticket !== current) return;
        setFullNames(Object.fromEntries(pairs));
      }).catch((cause: unknown) => {
        if (ticket === current) setError(cause instanceof Error ? cause.message : 'โหลดชื่อจริงไม่สำเร็จ');
      });
    }, (cause) => setError(cause.message));
  }, [operational]);

  useEffect(() => {
    if (!db || !pricing) return undefined;
    return onSnapshot(collection(db, collectionNames.branches), (snap) => {
      setBranches(snap.docs.map((item) => ({
        id: item.id,
        name: typeof item.get('name') === 'string' ? item.get('name') as string : item.id,
      })));
    });
  }, [pricing]);

  const summary = useMemo(() => scoreBranchScope(null, rows.map((row) => ({
    branchId: row.branchId,
    roles: row.roles,
  })), []), [rows]);

  const visible = useMemo(() => rows.filter((row) => {
    const approved = row.verificationStatus === 'APPROVED';
    if (statusTab === 'approved' ? !approved : approved) return false;
    if (statusTab === 'pending' || roleFilter === 'all') return true;
    return row.roles.includes(roleFilter);
  }), [roleFilter, rows, statusTab]);

  async function open(row: Row) {
    if (!db) return;
    setSelected(row);
    setRoles(row.roles);
    setPostBranchId(row.assignedBranchId ?? '');
    setError('');
    setReasonNeeded(false);
    const snap = await getDoc(doc(db, collectionNames.users, row.id, 'private', 'profile'));
    if (!snap.exists()) {
      setDetail(null);
      setReason('');
      return;
    }
    const profile = readPrivateProfile(snap.data());
    setDetail(profile);
    setReason(profile.rejectionReason ?? '');
  }

  async function saveStatus(status: VerificationStatus) {
    if (!db || !selected) return;
    const needsReason = status === 'REJECTED' || status === 'SUSPENDED';
    if (needsReason && !reason.trim()) {
      setReasonNeeded(true);
      setError('ใส่เหตุผลก่อนไม่อนุมัติหรือระงับ');
      reasonRef.current?.focus();
      return;
    }
    const desired = rolesForDecision(roles, selected.roles);
    const roleIssue = status === 'APPROVED' ? approvalIssue(desired, detail) : null;
    if (roleIssue) {
      setError(roleIssue);
      return;
    }
    const needsBranch = desired.includes('driver') || desired.includes('branch_admin');
    if (needsBranch && !postBranchId) {
      setError('เลือกสาขาที่สังกัดสำหรับพนักงานส่งหรือ admin สาขา');
      return;
    }
    setBusy(true);
    setError('');
    setReasonNeeded(false);
    const at = new Date().toISOString();
    const event: VerificationReviewEvent = {
      status,
      at,
      reason: needsReason ? reason.trim() : null,
    };
    try {
      const clientRoles: UserRole[] = desired.filter((role) => role !== 'branch_admin');
      if (selected.roles.includes('branch_admin')) clientRoles.push('branch_admin');
      await updateDoc(doc(db, collectionNames.users, selected.id), {
        roles: clientRoles,
        verificationStatus: status,
        verificationReviewedAt: at,
        verificationHistory: arrayUnion(event),
      });
      if (functions && pricing) {
        const call = httpsCallable<
          { uid: string; role: 'branch_admin' | 'driver'; assignedBranchId: string | null },
          { roles: UserRole[]; assignedBranchId: string | null }
        >(functions, 'assignUserBranchRole');
        for (const role of ['branch_admin', 'driver'] as const) {
          const want = desired.includes(role);
          const had = selected.roles.includes(role);
          const sameBranch = (selected.assignedBranchId ?? '') === postBranchId;
          if (want === had && (!want || sameBranch)) continue;
          await call({ uid: selected.id, role, assignedBranchId: want ? postBranchId : null });
        }
      }
      await setDoc(doc(db, collectionNames.users, selected.id, 'private', 'profile'), {
        rejectionReason: status === 'APPROVED' ? null : (needsReason ? reason.trim() : null),
        updatedAt: at,
      }, { merge: true });
      const next: Row = {
        ...selected,
        roles: desired,
        assignedBranchId: needsBranch ? postBranchId : selected.assignedBranchId,
        verificationStatus: status,
        verificationReviewedAt: at,
        verificationHistory: [...selected.verificationHistory, event],
      };
      setSelected(next);
      if (status === 'APPROVED') setReason('');
      flash(status === 'APPROVED'
        ? 'อนุมัติแล้ว และบันทึกเวลาไว้แล้ว'
        : status === 'REJECTED'
          ? 'บันทึกไม่อนุมัติ พร้อมเหตุผลและเวลาแล้ว'
          : 'ระงับบัญชี พร้อมเหตุผลและเวลาแล้ว');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'อัปเดตสถานะไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function removeUser(row: Row) {
    if (!db || !pricing) return;
    const label = row.displayName.trim() || fullNames[row.id] || row.id;
    if (!window.confirm(`ลบรายการของ ${label} ออกจากระบบ?\nการลบทำได้เฉพาะแอดมิน และกู้คืนไม่ได้`)) return;
    if (!window.confirm(`ยืนยันอีกครั้งว่าต้องการลบ ${label} จริง?\nกดตกลงครั้งนี้จึงจะลบ`)) return;
    setBusy(true);
    setError('');
    try {
      await deleteDoc(doc(db, collectionNames.users, row.id, 'private', 'profile'));
      await deleteDoc(doc(db, collectionNames.users, row.id));
      if (selected?.id === row.id) {
        setSelected(null);
        setDetail(null);
      }
      flash('ลบรายการแล้ว');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ลบรายการไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function seed() {
    if (!db || !storage) return;
    setBusy(true);
    setError('');
    try {
      const count = await seedMockUsers(db, storage);
      setRoleFilter('all');
      setStatusTab('pending');
      flash(`สร้างข้อมูลจำลอง ${count} คนแล้ว`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'สร้างข้อมูลจำลองไม่สำเร็จ';
      setError(`${message} ถ้าเป็น permission ให้ deploy firestore.rules และ storage.rules ก่อน`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">สมาชิกและผู้ใช้งาน</h1>
        {branchScope ? null : (
          <button type="button" disabled={busy} onClick={() => void seed()} className="rounded-xl border border-pine px-3 py-2 text-sm font-semibold text-pine disabled:opacity-50">
            สร้างข้อมูลจำลองผู้ใช้และเอกสาร
          </button>
        )}
      </div>
      {operational === '' ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      {operational ? <p className="text-sm text-stone-600">แสดงเฉพาะผู้ใช้ในสาขา {branchName(operational)}</p> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <article className="rounded-2xl bg-white p-3 shadow-sm"><p className="text-xs text-stone-500">{ROLE_LABEL.buyer}</p><p className="text-2xl font-bold">{summary.buyers}</p></article>
        <article className="rounded-2xl bg-white p-3 shadow-sm"><p className="text-xs text-stone-500">{ROLE_LABEL.seller}</p><p className="text-2xl font-bold">{summary.sellers}</p></article>
        <article className="rounded-2xl bg-white p-3 shadow-sm"><p className="text-xs text-stone-500">{ROLE_LABEL.driver}</p><p className="text-2xl font-bold">{summary.drivers}</p></article>
        <article className="rounded-2xl bg-white p-3 shadow-sm"><p className="text-xs text-stone-500">{ROLE_LABEL.branch_admin}</p><p className="text-2xl font-bold">{summary.branchAdmins}</p></article>
      </div>
      <div className="inline-flex rounded-xl bg-white p-1 shadow-sm">
        <button type="button" onClick={() => { openedTab.current = true; setStatusTab('pending'); }} className={`rounded-lg px-4 py-2 text-sm font-bold ${statusTab === 'pending' ? 'bg-pine text-white' : 'text-stone-600'}`}>รออนุมัติ</button>
        <button type="button" onClick={() => { openedTab.current = true; setStatusTab('approved'); }} className={`rounded-lg px-4 py-2 text-sm font-bold ${statusTab === 'approved' ? 'bg-pine text-white' : 'text-stone-600'}`}>อนุมัติแล้ว</button>
      </div>
      {statusTab === 'approved' ? (
        <div className="flex flex-wrap gap-2">
          {ROLE_FILTERS.map((item) => (
            <button key={item.id} type="button" onClick={() => setRoleFilter(item.id)} className={`rounded-full px-3 py-1 text-sm font-semibold ${roleFilter === item.id ? 'bg-pine text-white' : 'bg-white'}`}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {notice ? <p className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{notice}</p> : null}
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-emerald-50 text-stone-600">
            <tr>
              <th className="px-3 py-2">ชื่อ</th>
              <th className="px-3 py-2">สาขา</th>
              <th className="px-3 py-2">บทบาท</th>
              <th className="px-3 py-2">สถานะ</th>
              {pricing ? <th className="w-12 px-3 py-2"><span className="sr-only">ลบ</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr><td className="px-3 py-6 text-stone-500" colSpan={pricing ? 5 : 4}>{statusTab === 'pending' ? 'ไม่มีผู้รออนุมัติ' : 'ไม่มีรายการในตัวกรองนี้'}</td></tr>
            ) : visible.map((row) => (
              <tr key={row.id} className="border-t hover:bg-emerald-50">
                <td className="cursor-pointer px-3 py-3 font-semibold" onClick={() => void open(row)}>
                  <MemberName displayName={row.displayName} fullName={fullNames[row.id] ?? ''} />
                </td>
                <td className="cursor-pointer px-3 py-3" onClick={() => void open(row)}>
                  <BranchMark branchId={row.branchId} />
                </td>
                <td className="cursor-pointer px-3 py-3" onClick={() => void open(row)}>
                  {row.roles.map((role) => ROLE_LABEL[role]).join(', ') || '—'}
                </td>
                <td className="cursor-pointer px-3 py-3" onClick={() => void open(row)}>
                  <div>{verificationLabel(row.verificationStatus)}</div>
                  {row.verificationReviewedAt ? (
                    <div className="text-xs text-stone-500">{formatBangkokDateTime(row.verificationReviewedAt)}</div>
                  ) : null}
                </td>
                {pricing ? (
                  <td className="px-2 py-3">
                    <button
                      type="button"
                      disabled={busy}
                      title="ลบรายการ"
                      aria-label={`ลบ ${row.displayName || row.id}`}
                      className="rounded-lg p-2 text-stone-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                      onClick={(event) => {
                        event.stopPropagation();
                        void removeUser(row);
                      }}
                    >
                      <TrashIcon />
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => setSelected(null)}>
          <div className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-5" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-xl font-bold"><MemberName displayName={selected.displayName} fullName={detail?.fullName || fullNames[selected.id] || ''} /></h2>
                <p className="text-sm text-stone-500">{selected.id}</p>
                <p className="text-sm font-semibold text-pine">
                  ช่องทาง: {signupChannelLabel(detail?.signupChannel ?? null)}
                </p>
              </div>
              <div className="flex shrink-0 items-start gap-2">
                <div className={`min-w-[9.5rem] rounded-xl border px-3 py-2 text-right ${statusTone(selected.verificationStatus)}`}>
                  <p className="text-sm font-bold">{verificationLabel(selected.verificationStatus)}</p>
                  <p className="mt-0.5 text-xs opacity-80">
                    {selected.verificationReviewedAt
                      ? formatBangkokDateTime(selected.verificationReviewedAt)
                      : selected.verificationStatus === 'PENDING'
                        ? 'รอการตัดสินใจ'
                        : 'ยังไม่มีวันเวลา'}
                  </p>
                </div>
                <button type="button" onClick={() => setSelected(null)} className="text-sm font-semibold">ปิด</button>
              </div>
            </div>
            {detail?.rejectionReason && (selected.verificationStatus === 'REJECTED' || selected.verificationStatus === 'SUSPENDED') ? (
              <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-900">เหตุผล: {detail.rejectionReason}</p>
            ) : null}
            {selected.verificationHistory.length > 0 ? (
              <div className="mt-3 rounded-xl bg-stone-50 px-3 py-2 text-xs text-stone-600">
                <p className="font-semibold text-stone-700">ประวัติการตรวจ</p>
                <ul className="mt-1 space-y-1">
                  {[...selected.verificationHistory].reverse().slice(0, 5).map((event) => (
                    <li key={`${event.at}-${event.status}`}>
                      {verificationLabel(event.status)} · {formatBangkokDateTime(event.at)}
                      {event.reason ? ` · ${event.reason}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {detail ? (
              <dl className="mt-4 grid gap-1 text-sm">
                <div>ช่องทางสมัคร: {signupChannelLabel(detail.signupChannel)}</div>
                <div>บัญชีที่สมัคร: {detail.signupAccount || '—'}</div>
                <div>ชื่อ: {detail.firstName || '—'}</div>
                <div>นามสกุล: {detail.lastName || '—'}</div>
                <div>ชื่อที่แสดง: {detail.fullName || selected.displayName || '—'}</div>
                <div>เบอร์: {detail.phone || '—'}</div>
                <div>ที่อยู่: {detail.exactAddress || '—'}</div>
                <div>คำอธิบายสถานที่: {detail.pickupPlaces.map((place) => place.note.trim()).filter(Boolean).join(' · ') || '—'}</div>
                <div>พิกัด: {detail.location ? `${detail.location.lat}, ${detail.location.lng}` : '—'}</div>
                <div>
                  จุดรับของ: {detail.pickupPlaces.length === 0
                    ? '—'
                    : detail.pickupPlaces.map((place) => {
                      const bits = [
                        place.label || 'ไม่มีชื่อ',
                        place.exactAddress || 'ไม่มีที่อยู่',
                        place.note.trim() ? place.note.trim() : 'ไม่มีคำอธิบาย',
                        `${place.location.lat}, ${place.location.lng}`,
                      ];
                      return `${bits.join(' · ')}${place.id === detail.defaultPickupId ? ' (ค่าเริ่มต้น)' : ''}`;
                    }).join(' | ')}
                </div>
                <div>ธนาคาร: {detail.bankAccount?.bankCode || '—'}</div>
                <div>เลขบัญชี: {detail.bankAccount?.accountNumber || '—'}</div>
                <div>ชื่อบัญชี: {detail.bankAccount?.accountName || '—'}</div>
                <div>พร้อมเพย์: {detail.bankAccount?.promptPayId || '—'}</div>
              </dl>
            ) : <p className="mt-4 text-sm text-stone-500">ยังไม่มีข้อมูลส่วนตัว</p>}
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {(Object.keys(DOC_LABEL) as (keyof VerificationDocs)[]).map((key) => {
                const url = detail?.verificationDocs[key];
                return (
                  <button key={key} type="button" className="text-left" onClick={() => url && setPreview(url)} disabled={!url}>
                    <p className="text-xs font-semibold">{DOC_LABEL[key]}</p>
                    {url ? <img src={url} alt={DOC_LABEL[key]} className="mt-1 h-28 w-full rounded-xl object-cover" /> : <p className="mt-1 text-xs text-stone-400">ไม่มีไฟล์</p>}
                  </button>
                );
              })}
            </div>
            {branchScope ? null : <fieldset className="mt-4">
              <legend className="text-sm font-bold">บทบาท</legend>
              <p className="mt-1 text-xs text-stone-500">ผู้ซื้อกับผู้ขายอยู่บัญชีเดียวกันได้ พนักงานส่งกับ admin สาขาต้องคนละบัญชี และต้องมีเอกสารแนบแล้ว</p>
              {detail?.applyAsDriver ? <p className="mt-1 text-sm font-semibold text-amber-900">ผู้สมัครขอเป็นพนักงานส่ง</p> : null}
              <div className="mt-2 flex flex-wrap gap-3">
                {MEMBER_ROLES.map((role) => (
                  <label key={role} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={roles.includes(role)}
                      onChange={(event) => setRoles((current) => toggleMemberRole(current, role, event.target.checked))}
                    />
                    {ROLE_LABEL[role]}
                  </label>
                ))}
              </div>
              {roles.includes('driver') || roles.includes('branch_admin') ? (
                <label className="mt-3 block text-sm font-semibold">
                  สาขาที่สังกัด
                  <select className="mt-1 w-full rounded-xl border px-3 py-2" value={postBranchId} onChange={(event) => setPostBranchId(event.target.value)}>
                    <option value="">เลือกสาขา</option>
                    {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                  </select>
                </label>
              ) : null}
            </fieldset>}
            <label className="mt-4 block text-sm font-semibold">
              เหตุผล (บังคับเมื่อไม่อนุมัติหรือระงับ)
              <textarea
                ref={reasonRef}
                className={`mt-1 w-full rounded-xl border px-3 py-2 ${reasonNeeded ? 'border-red-500 ring-2 ring-red-200' : ''}`}
                rows={3}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (event.target.value.trim()) setReasonNeeded(false);
                }}
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void saveStatus('APPROVED')} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white disabled:opacity-50">อนุมัติ</button>
              <button type="button" disabled={busy} onClick={() => void saveStatus('REJECTED')} className="rounded-xl bg-red-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">ไม่อนุมัติ</button>
              <button type="button" disabled={busy} onClick={() => void saveStatus('SUSPENDED')} className="rounded-xl bg-stone-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">ระงับบัญชี</button>
            </div>
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/80 p-4" onClick={() => setPreview(null)}>
          <img src={preview} alt="เอกสารยืนยันตัวตน" className="max-h-[90vh] max-w-full rounded-xl" />
        </div>
      ) : null}

      {notice ? (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-full bg-pine px-4 py-2 text-sm font-semibold text-white shadow-lg">
          {notice}
        </div>
      ) : null}
    </section>
  );
}
