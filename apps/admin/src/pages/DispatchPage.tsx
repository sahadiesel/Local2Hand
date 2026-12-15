import { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { collectionNames, readBranchLocator, readPrivateProfile, type UserRole } from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { StopsMap, type MapPoint } from '../components/StopsMap';
import { db, functions } from '../firebase';

interface PaidOrder {
  id: string;
  title: string;
  status: string;
  size: string;
  buyerId: string;
  sellerId: string;
  pickupReady: boolean;
  windowText: string;
  note: string;
}

interface DraftStop {
  orderId: string;
  kind: 'PICKUP' | 'DROPOFF';
}

interface TripStopView {
  orderId: string;
  kind: 'PICKUP' | 'DROPOFF';
  sequence: number;
  status: string;
  proofImageUrls: string[];
  note: string;
}

interface TripView {
  id: string;
  tripDate: string;
  driverId: string;
  vehiclePlate: string;
  status: string;
  orderIds: string[];
  imagesPurgedAt: string | null;
  stops: TripStopView[];
}

interface Pin {
  lat: number;
  lng: number;
  name: string;
  address: string;
}

function messageOf(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

function readOrder(id: string, data: Record<string, unknown>): PaidOrder | null {
  if (typeof data.buyerId !== 'string' || typeof data.sellerId !== 'string') return null;
  const pickup = data.pickupReady && typeof data.pickupReady === 'object'
    ? data.pickupReady as { windowText?: unknown; note?: unknown }
    : null;
  return {
    id,
    title: typeof data.productTitle === 'string' && data.productTitle.trim() ? data.productTitle.trim() : 'สินค้า',
    status: typeof data.status === 'string' ? data.status : '',
    size: data.size === 'S' || data.size === 'M' || data.size === 'L' ? data.size : '',
    buyerId: data.buyerId,
    sellerId: data.sellerId,
    pickupReady: Boolean(pickup && typeof pickup.windowText === 'string' && pickup.windowText.trim()),
    windowText: pickup && typeof pickup.windowText === 'string' ? pickup.windowText : '',
    note: pickup && typeof pickup.note === 'string' ? pickup.note : '',
  };
}

function readTrip(id: string, data: Record<string, unknown>): TripView | null {
  if (typeof data.driverId !== 'string') return null;
  const stops: TripStopView[] = Array.isArray(data.stops)
    ? data.stops.flatMap((item, index): TripStopView[] => {
      if (!item || typeof item !== 'object') return [];
      const raw = item as Record<string, unknown>;
      const kind = raw.kind === 'PICKUP' ? 'PICKUP' : raw.kind === 'DROPOFF' ? 'DROPOFF' : null;
      if (!kind || typeof raw.orderId !== 'string') return [];
      return [{
        orderId: raw.orderId,
        kind,
        sequence: typeof raw.sequence === 'number' ? raw.sequence : index,
        status: typeof raw.status === 'string' ? raw.status : 'PENDING',
        proofImageUrls: Array.isArray(raw.proofImageUrls)
          ? raw.proofImageUrls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
          : [],
        note: typeof raw.note === 'string' ? raw.note : '',
      }];
    })
    : [];
  return {
    id,
    tripDate: typeof data.tripDate === 'string' ? data.tripDate : '',
    driverId: data.driverId,
    vehiclePlate: typeof data.vehiclePlate === 'string' ? data.vehiclePlate : '',
    status: typeof data.status === 'string' ? data.status : '',
    orderIds: Array.isArray(data.orderIds) ? data.orderIds.filter((item): item is string => typeof item === 'string') : [],
    imagesPurgedAt: typeof data.imagesPurgedAt === 'string' ? data.imagesPurgedAt : null,
    stops: [...stops].sort((left, right) => left.sequence - right.sequence),
  };
}

function syncStops(previous: DraftStop[], selected: PaidOrder[]): DraftStop[] {
  const ids = new Set(selected.map((order) => order.id));
  const kept = previous.filter((stop) => ids.has(stop.orderId));
  const present = new Set(kept.map((stop) => `${stop.orderId}:${stop.kind}`));
  const added: DraftStop[] = [];
  for (const order of selected) {
    if (!present.has(`${order.id}:PICKUP`)) added.push({ orderId: order.id, kind: 'PICKUP' });
    if (!present.has(`${order.id}:DROPOFF`)) added.push({ orderId: order.id, kind: 'DROPOFF' });
  }
  const next = [...kept];
  const firstDrop = next.findIndex((stop) => stop.kind === 'DROPOFF');
  next.splice(firstDrop === -1 ? next.length : firstDrop, 0, ...added.filter((stop) => stop.kind === 'PICKUP'));
  next.push(...added.filter((stop) => stop.kind === 'DROPOFF'));
  return next;
}

function moveStop(stops: DraftStop[], index: number, direction: -1 | 1): DraftStop[] {
  const target = index + direction;
  if (target < 0 || target >= stops.length) return stops;
  const next = [...stops];
  const current = next[index];
  const other = next[target];
  if (!current || !other) return stops;
  next[index] = other;
  next[target] = current;
  return next;
}

export function DispatchPage() {
  const { branchScope } = useAdminAuth();
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [pickedBranch, setPickedBranch] = useState('');
  const branchId = branchScope === null ? pickedBranch : branchScope;
  const [orders, setOrders] = useState<PaidOrder[]>([]);
  const [orderStatus, setOrderStatus] = useState<Record<string, string>>({});
  const [drivers, setDrivers] = useState<{ id: string; name: string }[]>([]);
  const [trips, setTrips] = useState<TripView[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [stops, setStops] = useState<DraftStop[]>([]);
  const [tripId, setTripId] = useState('');
  const [tripDate, setTripDate] = useState('');
  const [driverId, setDriverId] = useState('');
  const [plate, setPlate] = useState('');
  const [pins, setPins] = useState<Record<string, Pin | null>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => {
    if (!db) return undefined;
    return onSnapshot(query(collection(db, collectionNames.branches), where('isActive', '==', true)), (snap) => {
      const next = snap.docs.flatMap((item) => {
        const branch = readBranchLocator(item.id, item.data());
        return branch ? [{ id: branch.id, name: branch.name }] : [];
      });
      next.sort((left, right) => left.name.localeCompare(right.name, 'th'));
      setBranches(next);
    });
  }, []);

  useEffect(() => {
    setSelected([]);
    setStops([]);
    setTripId('');
    setDriverId('');
  }, [branchId]);

  useEffect(() => {
    if (!db || !branchId) return undefined;
    const database = db;
    const stopOrders = onSnapshot(query(collection(database, collectionNames.orders), where('branchId', '==', branchId)), (snap) => {
      const rows: PaidOrder[] = [];
      const statuses: Record<string, string> = {};
      snap.docs.forEach((item) => {
        const row = readOrder(item.id, item.data());
        if (!row) return;
        statuses[row.id] = row.status;
        if (row.status === 'PAID' || row.status === 'ASSIGNED_TRIP') rows.push(row);
      });
      setOrders(rows);
      setOrderStatus(statuses);
    });
    const driverQuery = branchScope === null
      ? collection(database, collectionNames.users)
      : query(collection(database, collectionNames.users), where('assignedBranchId', '==', branchId));
    const stopUsers = onSnapshot(driverQuery, (snap) => {
      setDrivers(snap.docs.flatMap((item) => {
        const roles = item.get('roles');
        const list = Array.isArray(roles) ? roles.filter((role): role is UserRole => typeof role === 'string') : [];
        const posted = item.get('assignedBranchId') === branchId;
        const rehearsalAdmin = branchScope === null && list.includes('admin');
        if (!posted && !rehearsalAdmin) return [];
        if (!list.includes('driver') && !list.includes('admin')) return [];
        const name = typeof item.get('displayName') === 'string' ? item.get('displayName').trim() : '';
        return [{ id: item.id, name: name || item.id }];
      }));
    });
    const stopTrips = onSnapshot(query(collection(database, collectionNames.deliveryTrips), where('branchId', '==', branchId)), (snap) => {
      setTrips(snap.docs.flatMap((item) => {
        const row = readTrip(item.id, item.data());
        return row ? [row] : [];
      }));
    });
    return () => {
      stopOrders();
      stopUsers();
      stopTrips();
    };
  }, [branchId, branchScope]);

  const selectable = useMemo(
    () => orders.filter((order) => order.status === 'PAID' || (tripId !== '' && order.status === 'ASSIGNED_TRIP')),
    [orders, tripId],
  );
  const selectedKey = selected.slice().sort().join('|');
  const selectedOrders = useMemo(
    () => selectable.filter((order) => selected.includes(order.id)),
    [selectable, selected],
  );

  useEffect(() => {
    setStops((current) => syncStops(current, selectedOrders));
  }, [selectedKey, selectedOrders]);

  useEffect(() => {
    if (!db) return undefined;
    const database = db;
    const uids = new Set<string>();
    selectedOrders.forEach((order) => {
      uids.add(order.buyerId);
      uids.add(order.sellerId);
    });
    let live = true;
    uids.forEach((uid) => {
      void getDoc(doc(database, collectionNames.users, uid, 'private', 'profile')).then((snap) => {
        if (!live) return;
        const profile = readPrivateProfile(snap.data() ?? {});
        setPins((current) => ({
          ...current,
          [uid]: profile.location
            ? { lat: profile.location.lat, lng: profile.location.lng, name: profile.fullName || uid, address: profile.exactAddress }
            : null,
        }));
      }).catch(() => {
        if (live) setPins((current) => ({ ...current, [uid]: null }));
      });
    });
    return () => {
      live = false;
    };
  }, [selectedKey, selectedOrders]);

  const points: MapPoint[] = stops.flatMap((stop, index) => {
    const order = selectedOrders.find((item) => item.id === stop.orderId);
    if (!order) return [];
    const pin = pins[stop.kind === 'PICKUP' ? order.sellerId : order.buyerId];
    if (!pin) return [];
    const title = stop.kind === 'PICKUP' ? 'รับของ' : 'ส่งของ';
    return [{
      lat: pin.lat,
      lng: pin.lng,
      kind: stop.kind,
      label: `${index + 1}. ${title} · ${pin.name} · ${pin.address}`,
    }];
  });

  function toggle(orderId: string) {
    setSelected((current) => (current.includes(orderId) ? current.filter((id) => id !== orderId) : [...current, orderId]));
  }

  function loadTrip(trip: TripView) {
    setTripId(trip.id);
    setTripDate(trip.tripDate);
    setDriverId(trip.driverId);
    setPlate(trip.vehiclePlate);
    setStops(trip.stops.map((stop) => ({ orderId: stop.orderId, kind: stop.kind })));
    setSelected(trip.orderIds);
    setSaved('');
    setError('');
  }

  async function saveTrip() {
    if (!functions || !branchId) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const call = httpsCallable<Record<string, unknown>, { tripId: string }>(functions, 'createOrUpdateDeliveryTrip');
      const result = await call({
        branchId,
        tripId: tripId || undefined,
        tripDate,
        driverId,
        vehiclePlate: plate,
        stops,
      });
      setSaved(`บันทึกรอบรถแล้ว ${result.data.tripId}`);
      setTripId(result.data.tripId);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">จัดรอบรถ EV</h1>
        <p className="mt-1 text-sm text-stone-600">จัดทีละสาขา ออเดอร์และคนขับต้องอยู่ในสาขาเดียวกัน ค่าเริ่มต้นจัดจุดรับของขึ้นก่อนแล้วตามด้วยจุดส่งของ</p>
      </div>
      {branchScope === '' ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      {branchScope === null ? (
        <label className="block max-w-sm text-sm font-semibold">
          สาขา
          <select value={pickedBranch} onChange={(event) => setPickedBranch(event.target.value)} className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2">
            <option value="">เลือกสาขา</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>
      ) : branchScope ? <p className="text-sm font-semibold text-pine">สาขา {branches.find((branch) => branch.id === branchScope)?.name ?? branchScope}</p> : null}
      {!branchId ? <p className="text-sm text-stone-500">เลือกสาขาก่อนจัดรอบรถ</p> : null}
      {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {saved ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{saved}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-3">
          <h2 className="font-bold">ออเดอร์สถานะ PAID</h2>
          {selectable.filter((order) => order.status === 'PAID' || selected.includes(order.id)).length === 0 ? (
            <p className="text-sm text-stone-500">ยังไม่มีออเดอร์ที่รอจัดรถ</p>
          ) : null}
          {selectable.filter((order) => order.status === 'PAID' || selected.includes(order.id)).map((order) => (
            <label key={order.id} className={`flex gap-3 rounded-2xl border p-3 ${order.pickupReady ? 'border-amber-300 bg-amber-50' : 'border-stone-200 bg-white'}`}>
              <input type="checkbox" checked={selected.includes(order.id)} onChange={() => toggle(order.id)} />
              <span className="space-y-1 text-sm">
                <span className="block font-semibold">{order.title}</span>
                <span className="block text-stone-600">ขนาด {order.size || '-'} · {order.status === 'ASSIGNED_TRIP' ? 'อยู่ในรอบนี้แล้ว' : 'รอจัดรถ'}</span>
                {order.pickupReady ? (
                  <span className="block font-semibold text-amber-800">พร้อมให้รถเข้ารับของ · {order.windowText}{order.note ? ` · ${order.note}` : ''}</span>
                ) : (
                  <span className="block text-stone-500">ผู้ขายยังไม่ได้กดพร้อมให้รถเข้ารับ</span>
                )}
              </span>
            </label>
          ))}
        </div>

        <form className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4" onSubmit={(event) => { event.preventDefault(); void saveTrip(); }}>
          <h2 className="font-bold">สร้างทริปประจำวัน</h2>
          <label className="block text-sm font-semibold">
            วันที่
            <input type="date" value={tripDate} onChange={(event) => setTripDate(event.target.value)} required className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2" />
          </label>
          <label className="block text-sm font-semibold">
            คนขับ
            <select value={driverId} onChange={(event) => setDriverId(event.target.value)} required className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2">
              <option value="">เลือกคนขับ</option>
              {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">
            ทะเบียนรถ EV
            <input value={plate} onChange={(event) => setPlate(event.target.value)} required className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-2" />
          </label>
          <div className="space-y-2">
            <p className="text-sm font-semibold">ลำดับจุดแวะ</p>
            {stops.map((stop, index) => {
              const order = orders.find((item) => item.id === stop.orderId);
              return (
                <div key={`${stop.orderId}-${stop.kind}-${index}`} className="flex items-center gap-2 text-sm">
                  <span className={`rounded-full px-2 py-1 font-bold ${stop.kind === 'PICKUP' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>
                    {stop.kind === 'PICKUP' ? 'รับของ' : 'ส่งของ'}
                  </span>
                  <span className="flex-1">{order?.title ?? stop.orderId}</span>
                  <button type="button" className="rounded-lg border px-2 py-1" onClick={() => setStops((current) => moveStop(current, index, -1))}>ขึ้น</button>
                  <button type="button" className="rounded-lg border px-2 py-1" onClick={() => setStops((current) => moveStop(current, index, 1))}>ลง</button>
                </div>
              );
            })}
          </div>
          <StopsMap points={points} />
          <button type="submit" disabled={busy || stops.length === 0} className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? 'กำลังบันทึก…' : tripId ? 'บันทึกการแก้ไขรอบรถ' : 'สร้างรอบรถ'}
          </button>
        </form>
      </div>

      <div className="space-y-3">
        <h2 className="text-xl font-bold">สถานะทริป</h2>
        {trips.length === 0 ? <p className="text-sm text-stone-500">ยังไม่มีรอบรถ</p> : null}
        {trips.map((trip) => (
          <article key={trip.id} className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold">{trip.tripDate || 'ไม่ระบุวัน'} · {trip.vehiclePlate || 'ไม่ระบุทะเบียน'} · {trip.status}</p>
                <p className="text-sm text-stone-500">{drivers.find((driver) => driver.id === trip.driverId)?.name ?? trip.driverId}</p>
              </div>
              {trip.status === 'PLANNED' ? (
                <button type="button" className="rounded-xl border border-emerald-700 px-3 py-2 text-sm font-semibold text-emerald-800" onClick={() => loadTrip(trip)}>
                  โหลดมาแก้ไข
                </button>
              ) : null}
            </div>
            {trip.imagesPurgedAt ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">ลบรูปภาพเพื่อประหยัดพื้นที่แล้ว</p> : null}
            {trip.stops.map((stop) => {
              const rejected = orderStatus[stop.orderId] === 'PICKUP_REJECTED';
              return (
                <div key={`${trip.id}-${stop.sequence}-${stop.kind}`} className="space-y-2 rounded-xl bg-stone-50 p-3 text-sm">
                  <p className="font-semibold">
                    {stop.sequence + 1}. {stop.kind === 'PICKUP' ? '[รับของ - Pickup]' : '[ส่งของ - Drop-off]'} · {stop.status}
                    {rejected ? ' · PICKUP_REJECTED' : ''}
                  </p>
                  {stop.note ? <p>{stop.note}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    {stop.proofImageUrls.map((url) => (
                      <a key={url} href={url} target="_blank" rel="noreferrer">
                        <img src={url} alt={stop.kind === 'PICKUP' ? 'Pickup Proof' : 'POD'} className="h-24 w-24 rounded-lg object-cover" />
                      </a>
                    ))}
                  </div>
                </div>
              );
            })}
          </article>
        ))}
      </div>
    </section>
  );
}
