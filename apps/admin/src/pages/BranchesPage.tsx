import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  businessRules,
  collectionNames,
  parseLatLng,
  type UserRole,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { HubMap } from '../components/HubMap';
import { db, functions } from '../firebase';

type BranchRow = {
  id: string;
  name: string;
  province: string;
  isHeadquarters: boolean;
  isActive: boolean;
  lat: number;
  lng: number;
  label: string;
  serviceRadiusKm: number;
  contactPhone: string;
};

type MigrationResult = {
  branchId?: string;
  createdBranch?: boolean;
  updated?: {
    users?: number;
    products?: number;
    orders?: number;
    deliveryTrips?: number;
    supportTickets?: number;
  };
};

const EMPTY: BranchRow = {
  id: '',
  name: '',
  province: '',
  isHeadquarters: false,
  isActive: true,
  lat: businessRules.hub.lat,
  lng: businessRules.hub.lng,
  label: businessRules.hub.label,
  serviceRadiusKm: businessRules.serviceRadiusKm || 30,
  contactPhone: '',
};

function readBranch(id: string, data: Record<string, unknown>): BranchRow | null {
  const hub = data.hubLocation && typeof data.hubLocation === 'object'
    ? data.hubLocation as { lat?: unknown; lng?: unknown; label?: unknown }
    : {};
  if (typeof hub.lat !== 'number' || typeof hub.lng !== 'number') return null;
  return {
    id,
    name: typeof data.name === 'string' ? data.name : id,
    province: typeof data.province === 'string' ? data.province : '',
    isHeadquarters: data.isHeadquarters === true,
    isActive: data.isActive !== false,
    lat: hub.lat,
    lng: hub.lng,
    label: typeof hub.label === 'string' ? hub.label : '',
    serviceRadiusKm: typeof data.serviceRadiusKm === 'number' ? data.serviceRadiusKm : 30,
    contactPhone: typeof data.contactPhone === 'string' ? data.contactPhone : '',
  };
}

function migrationText(result: MigrationResult): string {
  const updated = result.updated ?? {};
  const parts = [
    `ผู้ใช้ ${updated.users ?? 0}`,
    `สินค้า ${updated.products ?? 0}`,
    `ออเดอร์ ${updated.orders ?? 0}`,
    `รอบรถ ${updated.deliveryTrips ?? 0}`,
    `ข้อความติดต่อ ${updated.supportTickets ?? 0}`,
  ];
  const created = result.createdBranch ? 'สร้างสาขา hatyai แล้ว' : 'สาขา hatyai มีอยู่แล้ว จึงไม่เขียนทับ';
  return `${created} อัปเดตเอกสารที่ยังไม่มีสาขา: ${parts.join(' · ')}`;
}

export function BranchesPage() {
  const { pricing } = useAdminAuth();
  const [rows, setRows] = useState<BranchRow[]>([]);
  const [admins, setAdmins] = useState<Record<string, number>>({});
  const [form, setForm] = useState<BranchRow>(EMPTY);
  const [editing, setEditing] = useState(false);
  const [paste, setPaste] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db || !pricing) return undefined;
    const database = db;
    const stopBranches = onSnapshot(collection(database, collectionNames.branches), (snap) => {
      const next = snap.docs.flatMap((item) => {
        const row = readBranch(item.id, item.data());
        return row ? [row] : [];
      });
      next.sort((left, right) => Number(right.isHeadquarters) - Number(left.isHeadquarters) || left.name.localeCompare(right.name, 'th'));
      setRows(next);
    }, (cause) => setError(cause.message));
    const stopUsers = onSnapshot(collection(database, collectionNames.users), (snap) => {
      const counts: Record<string, number> = {};
      snap.docs.forEach((item) => {
        const roles = item.get('roles');
        const branchId = item.get('assignedBranchId');
        const isBranchAdmin = Array.isArray(roles) && roles.includes('branch_admin' satisfies UserRole);
        if (!isBranchAdmin || typeof branchId !== 'string' || !branchId) return;
        counts[branchId] = (counts[branchId] ?? 0) + 1;
      });
      setAdmins(counts);
    });
    return () => {
      stopBranches();
      stopUsers();
    };
  }, [pricing]);

  const headquartersName = useMemo(
    () => rows.find((row) => row.isHeadquarters)?.name ?? '',
    [rows],
  );

  useEffect(() => {
    if (editing || form.id) return;
    setForm((current) => (
      current.isHeadquarters === (rows.length === 0)
        ? current
        : { ...current, isHeadquarters: rows.length === 0 }
    ));
  }, [editing, form.id, rows.length]);

  function patch(next: Partial<BranchRow>) {
    setForm((current) => ({ ...current, ...next }));
  }

  function applyPaste() {
    const point = parseLatLng(paste);
    if (!point) {
      setError('อ่านพิกัดไม่ได้ วางในรูป 7.6167, 100.0742 หรือลิงก์ Google Maps');
      return;
    }
    setError('');
    patch({ lat: point.lat, lng: point.lng });
  }

  function edit(row: BranchRow) {
    setForm(row);
    setEditing(true);
    setError('');
    setMessage('');
  }

  function startNew() {
    setForm(EMPTY);
    setEditing(false);
    setPaste('');
    setError('');
    setMessage('');
  }

  async function save(makeHeadquarters: boolean) {
    if (!functions || !pricing) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'upsertBranch');
      await call({
        id: form.id.trim(),
        name: form.name.trim(),
        province: form.province.trim(),
        isHeadquarters: makeHeadquarters || form.isHeadquarters,
        isActive: form.isActive,
        hubLocation: { lat: form.lat, lng: form.lng, label: form.label.trim() },
        serviceRadiusKm: form.serviceRadiusKm,
        contactPhone: form.contactPhone.trim() || null,
      });
      setMessage(makeHeadquarters ? 'ตั้งเป็นสำนักงานใหญ่แล้ว' : 'บันทึกสาขาแล้ว');
      setEditing(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'บันทึกสาขาไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  async function migrate() {
    if (!functions || !pricing) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable<Record<string, never>, MigrationResult>(functions, 'migrateExistingDataToDefaultBranch');
      const result = await call({});
      setMessage(migrationText(result.data));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ย้ายข้อมูลไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  if (!pricing) {
    return <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">เฉพาะแอดมินสำนักงานใหญ่ที่จัดการสาขา</p>;
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">จัดการสาขา (Branches)</h1>
          <p className="mt-1 text-sm text-stone-600">
            มีสำนักงานใหญ่ได้แห่งเดียว{headquartersName ? ` ตอนนี้คือ ${headquartersName}` : ''} การเงินทั้งระบบยังอยู่ที่สำนักงานใหญ่
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => void migrate()} className="rounded-xl border border-pine px-3 py-2 text-sm font-semibold text-pine disabled:opacity-50">
          ย้ายข้อมูลเดิมเข้าสาขาเริ่มต้น (หาดใหญ่)
        </button>
      </div>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-emerald-50 text-stone-600">
            <tr>
              <th className="px-3 py-2">สาขา</th>
              <th className="px-3 py-2">ประเภท</th>
              <th className="px-3 py-2">สถานะ</th>
              <th className="px-3 py-2">Hub</th>
              <th className="px-3 py-2">รัศมี</th>
              <th className="px-3 py-2">แอดมินสาขา</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="px-3 py-6 text-stone-500" colSpan={6}>ยังไม่มีสาขา</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="cursor-pointer border-t hover:bg-emerald-50" onClick={() => edit(row)}>
                <td className="px-3 py-3">
                  <p className="font-semibold">{row.name}</p>
                  <p className="text-xs text-stone-500">{row.province} · {row.id}</p>
                </td>
                <td className="px-3 py-3">
                  {row.isHeadquarters ? (
                    <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">[สำนักงานใหญ่]</span>
                  ) : (
                    <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-bold text-sky-950">[สาขา]</span>
                  )}
                </td>
                <td className="px-3 py-3">
                  {row.isActive ? (
                    <span className="font-semibold text-emerald-800">เปิดให้บริการ</span>
                  ) : (
                    <span className="font-semibold text-stone-500">ปิด</span>
                  )}
                </td>
                <td className="px-3 py-3">{row.label}<br />{row.lat.toFixed(5)}, {row.lng.toFixed(5)}</td>
                <td className="px-3 py-3">{row.serviceRadiusKm} กม.</td>
                <td className="px-3 py-3">{admins[row.id] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <form className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold">{editing ? 'แก้ไขสาขา' : 'เพิ่มสาขา'}</h2>
            <button type="button" onClick={startNew} className="text-sm font-semibold text-pine">สาขาใหม่</button>
          </div>
          <label className="block text-sm font-semibold">
            รหัสสาขา
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.id} disabled={editing} onChange={(event) => patch({ id: event.target.value.toLowerCase() })} placeholder="phatthalung" />
          </label>
          <label className="block text-sm font-semibold">
            ชื่อสาขา
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder="พัทลุง" />
          </label>
          <label className="block text-sm font-semibold">
            จังหวัด
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.province} onChange={(event) => patch({ province: event.target.value })} />
          </label>
          <label className="block text-sm font-semibold">
            เบอร์ติดต่อสาขา
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.contactPhone} onChange={(event) => patch({ contactPhone: event.target.value })} />
          </label>
          <label className="block text-sm font-semibold">
            รัศมี (กม.)
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.serviceRadiusKm} onChange={(event) => patch({ serviceRadiusKm: Number(event.target.value) })} />
          </label>
          <label className="block text-sm font-semibold">
            ชื่อจุด Hub
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.label} onChange={(event) => patch({ label: event.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm font-semibold">
              ละติจูด
              <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.lat} onChange={(event) => patch({ lat: Number(event.target.value) })} />
            </label>
            <label className="text-sm font-semibold">
              ลองจิจูด
              <input className="mt-1 w-full rounded-xl border px-3 py-2" value={form.lng} onChange={(event) => patch({ lng: Number(event.target.value) })} />
            </label>
          </div>
          <label className="block text-sm font-semibold">
            วางพิกัดจาก Google Maps
            <textarea className="mt-1 w-full rounded-xl border px-3 py-2" rows={2} value={paste} onChange={(event) => setPaste(event.target.value)} />
          </label>
          <button type="button" onClick={applyPaste} className="rounded-xl bg-stone-800 px-3 py-2 text-sm font-semibold text-white">ใช้พิกัดที่วาง</button>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={form.isActive} onChange={(event) => patch({ isActive: event.target.checked })} />
            เปิดให้บริการสาขานี้
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white disabled:opacity-50">บันทึกสาขา</button>
            <button type="button" disabled={busy} onClick={() => void save(true)} className="rounded-xl bg-amber-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">ตั้งเป็นสำนักงานใหญ่</button>
          </div>
        </form>
        <HubMap
          lat={Number.isFinite(form.lat) ? form.lat : businessRules.hub.lat}
          lng={Number.isFinite(form.lng) ? form.lng : businessRules.hub.lng}
          radiusKm={Number.isFinite(form.serviceRadiusKm) ? form.serviceRadiusKm : 30}
          onPick={(lat, lng) => patch({ lat, lng })}
        />
      </div>
    </section>
  );
}
