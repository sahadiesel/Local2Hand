import { useEffect, useRef, useState } from 'react';
import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  BUSINESS_RULES_DOC_ID,
  businessRules,
  collectionNames,
  formatBranchNo,
  highestBranchSequence,
  parseLatLng,
  type UserRole,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { HubMap } from './HubMap';
import { useHqBranch, type BranchOption } from '../hqBranch';
import { db, functions } from '../firebase';

type Draft = {
  id: string;
  name: string;
  province: string;
  isHeadquarters: boolean;
  branchNo: string | null;
  isActive: boolean;
  contactPhone: string;
  lat: number;
  lng: number;
  radius: number;
};

type UpsertResult = { branchId?: string; branchNo?: string | null };

type MigrationResult = {
  createdBranch?: boolean;
  updated?: {
    users?: number;
    products?: number;
    orders?: number;
    deliveryTrips?: number;
    supportTickets?: number;
  };
};

function blankDraft(home: BranchOption | undefined, first: boolean): Draft {
  return {
    id: '',
    name: '',
    province: '',
    isHeadquarters: first,
    branchNo: null,
    isActive: true,
    contactPhone: '',
    lat: home?.lat ?? businessRules.hub.lat,
    lng: home?.lng ?? businessRules.hub.lng,
    radius: home?.serviceRadiusKm ?? businessRules.serviceRadiusKm,
  };
}

function draftFrom(row: BranchOption): Draft {
  return {
    id: row.id,
    name: row.name,
    province: row.province,
    isHeadquarters: row.isHeadquarters,
    branchNo: row.branchNo,
    isActive: row.isActive,
    contactPhone: row.contactPhone,
    lat: row.lat,
    lng: row.lng,
    radius: row.serviceRadiusKm,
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

export function BranchDesk() {
  const { pricing } = useAdminAuth();
  const { branches, viewBranchId, setViewBranchId, creating } = useHqBranch();
  const [draft, setDraft] = useState<Draft>(() => blankDraft(undefined, true));
  const [paste, setPaste] = useState('');
  const [admins, setAdmins] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const synced = useRef('');
  const dirty = useRef(false);
  const opened = useRef(false);

  const home = branches.find((row) => row.isHeadquarters);
  const selected = branches.find((row) => row.id === viewBranchId) ?? null;
  const editing = !creating && selected !== null;

  useEffect(() => {
    if (!creating) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    synced.current = '';
    dirty.current = false;
    setPaste('');
    setError('');
    setMessage('');
    setDraft(blankDraft(home, branches.length === 0));
  }, [branches.length, creating, home]);

  useEffect(() => {
    if (creating || !selected) return;
    const switched = synced.current !== selected.id;
    if (switched) dirty.current = false;
    if (dirty.current) return;
    synced.current = selected.id;
    if (switched) {
      setPaste('');
      setError('');
      setMessage('');
    }
    setDraft(draftFrom(selected));
  }, [creating, selected]);

  useEffect(() => {
    if (!db || !pricing) return undefined;
    return onSnapshot(collection(db, collectionNames.users), (snap) => {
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
  }, [pricing]);

  function patch(next: Partial<Draft>) {
    dirty.current = true;
    setDraft((current) => ({ ...current, ...next }));
  }

  function applyPaste() {
    const point = parseLatLng(paste);
    if (!point) {
      setError('อ่านพิกัดไม่ได้ วางในรูป 7.0086, 100.4747 หรือลิงก์ Google Maps');
      return;
    }
    setError('');
    patch({ lat: point.lat, lng: point.lng });
  }

  function useCurrent() {
    if (!navigator.geolocation) {
      setError('เบราว์เซอร์นี้ไม่เปิดตำแหน่ง');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setError('');
        patch({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      () => setError('ดึงพิกัดปัจจุบันไม่สำเร็จ'),
    );
  }

  async function save() {
    if (!functions || !pricing) return;
    const name = draft.name.trim();
    if (!name || !draft.province.trim()) {
      setError('ใส่ชื่อสาขาและจังหวัด');
      setMessage('');
      return;
    }
    if (creating && draft.isHeadquarters && !draft.id.trim()) {
      setError('รหัสสำนักงานใหญ่ต้องเป็นภาษาอังกฤษตัวพิมพ์เล็ก เช่น hatyai');
      setMessage('');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable<Record<string, unknown>, UpsertResult>(functions, 'upsertBranch');
      const result = await call({
        id: draft.isHeadquarters || editing ? draft.id.trim() : '',
        name,
        province: draft.province.trim(),
        isHeadquarters: draft.isHeadquarters,
        isActive: draft.isActive,
        hubLocation: { lat: draft.lat, lng: draft.lng, label: name },
        serviceRadiusKm: draft.radius,
        contactPhone: draft.contactPhone.trim() || null,
      });
      const savedId = result.data.branchId ?? draft.id;
      const savedNo = result.data.branchNo ?? null;
      if (draft.isHeadquarters && db) {
        await setDoc(doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), {
          hub: { lat: draft.lat, lng: draft.lng, label: name },
          serviceRadiusKm: draft.radius,
        }, { merge: true });
      }
      setDraft((current) => ({ ...current, id: savedId, branchNo: savedNo }));
      synced.current = savedId;
      setViewBranchId(savedId);
      setMessage(savedNo ? `บันทึกสาขาแล้ว รหัส ${savedNo}` : 'บันทึกสำนักงานใหญ่แล้ว มีได้จุดเดียว');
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

  const nextNo = formatBranchNo(highestBranchSequence(branches.map((row) => ({ id: row.id, branchNo: row.branchNo }))) + 1);
  const showForm = creating || editing;

  return (
    <section className="space-y-3">
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}
      {showForm ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <form className="space-y-3 rounded-2xl bg-white p-4 shadow-sm" onSubmit={(event) => { event.preventDefault(); void save(); }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold">{creating ? 'เพิ่มสาขา' : `แก้ไข ${draft.name || 'สาขา'}`}</h2>
              <button type="button" onClick={() => setViewBranchId(null)} className="text-sm font-semibold text-pine">ดูทุกสาขา</button>
            </div>
            {creating && draft.isHeadquarters ? (
              <label className="block text-sm font-semibold">
                รหัสสำนักงานใหญ่
                <input className="mt-1 w-full rounded-xl border px-3 py-2" value={draft.id} disabled={!pricing} onChange={(event) => patch({ id: event.target.value.toLowerCase() })} placeholder="hatyai" />
              </label>
            ) : (
              <p className="rounded-xl bg-stone-50 px-3 py-2 text-sm">
                {draft.branchNo
                  ? `รหัสสาขา ${draft.branchNo}`
                  : draft.isHeadquarters
                    ? 'สำนักงานใหญ่มีได้จุดเดียว และไม่มีรหัสรัน'
                    : `รหัสสาขา ${nextNo ?? ''} ระบบกำหนดให้อัตโนมัติ`}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold">
                ละติจูด
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.lat} onChange={(event) => patch({ lat: Number(event.target.value) })} />
              </label>
              <label className="block text-sm font-semibold">
                ลองจิจูด
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.lng} onChange={(event) => patch({ lng: Number(event.target.value) })} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold">
                สาขา
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.name} onChange={(event) => patch({ name: event.target.value })} placeholder="พัทลุง" />
              </label>
              <label className="block text-sm font-semibold">
                ประเภท
                <select className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.isHeadquarters ? 'hq' : 'branch'} onChange={(event) => patch({ isHeadquarters: event.target.value === 'hq' })}>
                  <option value="hq">สำนักงานใหญ่</option>
                  <option value="branch">สาขา</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-semibold">
                จังหวัด
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.province} onChange={(event) => patch({ province: event.target.value })} />
              </label>
              <label className="block text-sm font-semibold">
                เบอร์ติดต่อสาขา
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.contactPhone} onChange={(event) => patch({ contactPhone: event.target.value })} />
              </label>
            </div>
            <label className="block text-sm font-semibold">
              วางพิกัดจาก Google Maps
              <textarea className="mt-1 w-full rounded-xl border px-3 py-2" rows={2} disabled={!pricing} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder="7.0086, 100.4747" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={applyPaste} disabled={!pricing} className="rounded-xl bg-stone-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">ใช้พิกัดที่วาง</button>
              <button type="button" onClick={useCurrent} disabled={!pricing} className="rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">ดึงพิกัดปัจจุบัน</button>
            </div>
            <div className="grid grid-cols-2 items-end gap-3">
              <label className="block text-sm font-semibold">
                รัศมีให้บริการ (กม.)
                <input className="mt-1 w-full rounded-xl border px-3 py-2" disabled={!pricing} value={draft.radius} onChange={(event) => patch({ radius: Number(event.target.value) })} />
              </label>
              <label className="flex items-center gap-2 pb-2 text-sm font-semibold">
                <input type="checkbox" disabled={!pricing} checked={draft.isActive} onChange={(event) => patch({ isActive: event.target.checked })} />
                เปิดให้บริการ
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={!pricing || busy} className="rounded-xl bg-pine px-3 py-2 text-sm font-bold text-white disabled:opacity-50">บันทึกสาขา</button>
              {creating ? (
                <button type="button" onClick={() => setViewBranchId(viewBranchId)} className="rounded-xl border border-stone-300 px-3 py-2 text-sm font-semibold">ยกเลิก</button>
              ) : null}
            </div>
          </form>
          <HubMap
            lat={Number.isFinite(draft.lat) ? draft.lat : businessRules.hub.lat}
            lng={Number.isFinite(draft.lng) ? draft.lng : businessRules.hub.lng}
            radiusKm={Number.isFinite(draft.radius) ? draft.radius : 30}
            onPick={(lat, lng) => patch({ lat, lng })}
          />
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold">ทุกสาขา</h2>
              <p className="text-sm text-stone-600">เลือกแถวเพื่อเปิดรายละเอียดของสาขานั้น{home ? ` สำนักงานใหญ่ตอนนี้คือ ${home.name}` : ''}</p>
            </div>
            <button type="button" disabled={!pricing || busy} onClick={() => void migrate()} className="rounded-xl border border-pine px-3 py-2 text-sm font-semibold text-pine disabled:opacity-50">
              ย้ายข้อมูลเดิมเข้าสาขาเริ่มต้น (หาดใหญ่)
            </button>
          </div>
          <div className="overflow-x-auto">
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
                {branches.length === 0 ? (
                  <tr><td className="px-3 py-6 text-stone-500" colSpan={6}>ยังไม่มีสาขา</td></tr>
                ) : branches.map((row) => (
                  <tr key={row.id} className="cursor-pointer border-t hover:bg-emerald-50" onClick={() => setViewBranchId(row.id)}>
                    <td className="px-3 py-3">
                      <p className="font-semibold">{row.name}</p>
                      <p className="text-xs text-stone-500">{row.province} · {row.branchNo ?? (row.isHeadquarters ? 'สำนักงานใหญ่' : row.id)}</p>
                    </td>
                    <td className="px-3 py-3">
                      {row.isHeadquarters ? (
                        <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-950">สำนักงานใหญ่</span>
                      ) : (
                        <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-bold text-sky-950">สาขา</span>
                      )}
                    </td>
                    <td className="px-3 py-3">{row.isActive ? <span className="font-semibold text-emerald-800">เปิดให้บริการ</span> : <span className="font-semibold text-stone-500">ปิด</span>}</td>
                    <td className="px-3 py-3">{row.lat.toFixed(5)}, {row.lng.toFixed(5)}</td>
                    <td className="px-3 py-3">{row.serviceRadiusKm} กม.</td>
                    <td className="px-3 py-3">{admins[row.id] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
