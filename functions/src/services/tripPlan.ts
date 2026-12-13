import { inspectText, type DeliveryStop } from '@local2hand/shared';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface TripStopInput {
  orderId: string;
  kind: 'PICKUP' | 'DROPOFF';
}

export interface TripPlan {
  tripId: string | null;
  tripDate: string;
  driverId: string;
  vehiclePlate: string;
  stops: TripStopInput[];
  orderIds: string[];
}

export function readTripPlan(data: unknown): { ok: true; plan: TripPlan } | { ok: false; message: string } {
  if (!data || typeof data !== 'object') return { ok: false, message: 'ข้อมูลไม่ครบ' };
  const raw = data as Record<string, unknown>;
  const tripId = raw.tripId === undefined || raw.tripId === null || raw.tripId === '' ? null : raw.tripId;
  if (tripId !== null && (typeof tripId !== 'string' || !ID.test(tripId))) {
    return { ok: false, message: 'รหัสทริปไม่ถูกต้อง' };
  }
  if (typeof raw.tripDate !== 'string' || !DAY.test(raw.tripDate) || Number.isNaN(Date.parse(`${raw.tripDate}T00:00:00.000Z`))) {
    return { ok: false, message: 'ระบุวันที่วิ่งเป็น YYYY-MM-DD' };
  }
  if (typeof raw.driverId !== 'string' || !ID.test(raw.driverId)) return { ok: false, message: 'เลือกคนขับ' };
  if (typeof raw.vehiclePlate !== 'string') return { ok: false, message: 'ระบุทะเบียนรถ' };
  const vehiclePlate = raw.vehiclePlate.trim();
  if (vehiclePlate.length < 2 || vehiclePlate.length > 20) {
    return { ok: false, message: 'ทะเบียนรถต้องมี 2 ถึง 20 ตัวอักษร' };
  }
  if (!inspectText(vehiclePlate).allowed) return { ok: false, message: 'ทะเบียนรถต้องไม่ใส่เบอร์โทรหรือไลน์' };
  if (!Array.isArray(raw.stops) || raw.stops.length < 2 || raw.stops.length > 40) {
    return { ok: false, message: 'เลือกอย่างน้อย 1 ออเดอร์ และไม่เกิน 20 ออเดอร์' };
  }
  const stops: TripStopInput[] = [];
  const counts = new Map<string, { pickup: number; dropoff: number }>();
  for (const item of raw.stops) {
    if (!item || typeof item !== 'object') return { ok: false, message: 'จุดแวะไม่ถูกต้อง' };
    const stop = item as { orderId?: unknown; kind?: unknown };
    if (typeof stop.orderId !== 'string' || !ID.test(stop.orderId)) return { ok: false, message: 'รหัสออเดอร์ไม่ถูกต้อง' };
    if (stop.kind !== 'PICKUP' && stop.kind !== 'DROPOFF') return { ok: false, message: 'จุดแวะต้องเป็นรับของหรือส่งของ' };
    stops.push({ orderId: stop.orderId, kind: stop.kind });
    const tally = counts.get(stop.orderId) ?? { pickup: 0, dropoff: 0 };
    if (stop.kind === 'PICKUP') tally.pickup += 1;
    else tally.dropoff += 1;
    counts.set(stop.orderId, tally);
  }
  for (const tally of counts.values()) {
    if (tally.pickup !== 1 || tally.dropoff !== 1) {
      return { ok: false, message: 'แต่ละออเดอร์ต้องมีจุดรับของ 1 จุดและจุดส่งของ 1 จุด' };
    }
  }
  return {
    ok: true,
    plan: {
      tripId,
      tripDate: raw.tripDate,
      driverId: raw.driverId,
      vehiclePlate,
      stops,
      orderIds: [...counts.keys()],
    },
  };
}

export function readStops(value: unknown): DeliveryStop[] {
  if (!Array.isArray(value)) return [];
  const stops: DeliveryStop[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const kind = raw.kind === 'PICKUP' || raw.kind === 'DROPOFF' ? raw.kind : null;
    if (typeof raw.orderId !== 'string' || typeof raw.userId !== 'string' || !kind) continue;
    const status = raw.status === 'DONE' || raw.status === 'REJECTED' ? raw.status : 'PENDING';
    const proofs = Array.isArray(raw.proofImageUrls)
      ? raw.proofImageUrls.filter((url): url is string => typeof url === 'string')
      : [];
    stops.push({
      orderId: raw.orderId,
      kind,
      userId: raw.userId,
      sequence: typeof raw.sequence === 'number' ? raw.sequence : stops.length,
      status,
      note: typeof raw.note === 'string' ? raw.note : null,
      proofImageUrls: proofs,
    });
  }
  return stops;
}
