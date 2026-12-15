import { type DocumentData, type Firestore, type QueryDocumentSnapshot, type Transaction, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  DROPOFF_PROOF_MAX,
  DROPOFF_PROOF_MIN,
  PICKUP_PROOF_MAX,
  PICKUP_PROOF_MIN,
  businessRulesPath,
  claimDeadlineFromDelivery,
  BRANCH_SLUG,
  canDispatchBranch,
  collectionNames,
  deliveryTripBranchDecision,
  deliveryOtpPath,
  emptyOrderClaim,
  inspectText,
  nextActiveDriverIds,
  parseBusinessRules,
  privateProfilePath,
  readSellerStats,
  recordCompletedSale,
  proofUrlsAccepted,
  userStillNeedsDriver,
  type DeliveryStop,
  type OpenDriverStop,
} from '@local2hand/shared';
import './admin';
import { callerCanDrive, callerIsPurgeAdmin } from './auth';
import { readOrderId } from './slipImage';
import { deliveryOtpMatches, generateDeliveryOtp, hashDeliveryOtp } from './services/deliveryOtp';
import { readStops, readTripPlan, type TripPlan } from './services/tripPlan';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const OTP_LOCK = 8;

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function readPepper(): string {
  const pepper = process.env.OTP_PEPPER ?? '';
  if (pepper.trim().length < 16) throw new HttpsError('failed-precondition', 'ยังไม่ได้ตั้ง OTP_PEPPER');
  return pepper.trim();
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function textId(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function catalogPhotos(data: DocumentData | undefined): string[] {
  const urls = data?.photoUrls;
  if (!Array.isArray(urls)) return [];
  return urls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://')).slice(0, 5);
}

function cleanNote(value: unknown, required: boolean): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpsError('invalid-argument', 'ระบุเหตุผล');
    return null;
  }
  if (typeof value !== 'string') throw new HttpsError('invalid-argument', 'ข้อความไม่ถูกต้อง');
  const note = value.trim();
  if (required && (note.length < 5 || note.length > 300)) {
    throw new HttpsError('invalid-argument', 'เหตุผลต้องมี 5 ถึง 300 ตัวอักษร');
  }
  if (!required && note.length > 300) throw new HttpsError('invalid-argument', 'หมายเหตุยาวเกิน 300 ตัวอักษร');
  if (note.length === 0) return null;
  if (!inspectText(note).allowed) throw new HttpsError('invalid-argument', 'ห้ามใส่เบอร์โทรหรือไลน์ในหมายเหตุ');
  return note;
}

function readProofs(
  data: unknown,
  tripId: string,
  orderId: string,
  kind: 'pickup' | 'dropoff',
  min: number,
  max: number,
): string[] {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const urls = (data as { proofImageUrls?: unknown }).proofImageUrls;
  if (!Array.isArray(urls) || urls.some((url) => typeof url !== 'string')) {
    throw new HttpsError('invalid-argument', 'ระบุลิงก์รูปหลักฐาน');
  }
  const prefix = `trip_proofs/${tripId}/${orderId}/${kind}/`;
  if (!proofUrlsAccepted(urls, prefix, min, max)) {
    throw new HttpsError('invalid-argument', `ต้องมีรูปหลักฐาน ${min}–${max} รูปในโฟลเดอร์ของงานนี้`);
  }
  return urls;
}

function readTripId(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const tripId = (data as { tripId?: unknown }).tripId;
  if (typeof tripId !== 'string' || !ID.test(tripId)) throw new HttpsError('invalid-argument', 'รหัสทริปไม่ถูกต้อง');
  return tripId;
}

async function assertAssignedDriver(uid: string, token: object | undefined, driverId: string): Promise<void> {
  if (uid !== driverId) throw new HttpsError('permission-denied', 'เฉพาะคนขับของรอบนี้');
  if (!(await callerCanDrive(uid, token))) throw new HttpsError('permission-denied', 'เฉพาะคนขับหรือแอดมิน');
}

function stopsOf(doc: QueryDocumentSnapshot): OpenDriverStop[] {
  const driverId = textId(doc.get('driverId'));
  const tripStatus = textId(doc.get('status'));
  return readStops(doc.get('stops')).map((stop) => ({
    tripId: doc.id,
    orderId: stop.orderId,
    userId: stop.userId,
    driverId,
    tripStatus,
    stopStatus: stop.status,
  }));
}

function asOpenStops(tripId: string, driverId: string, tripStatus: string, stops: readonly DeliveryStop[]): OpenDriverStop[] {
  return stops.map((stop) => ({
    tripId,
    orderId: stop.orderId,
    userId: stop.userId,
    driverId,
    tripStatus,
    stopStatus: stop.status,
  }));
}

async function driverTripStops(tx: Transaction, db: Firestore, driverId: string): Promise<OpenDriverStop[]> {
  const snap = await tx.get(db.collection(collectionNames.deliveryTrips).where('driverId', '==', driverId));
  return snap.docs.flatMap(stopsOf);
}

function writeDriverGrants(input: {
  tx: Transaction;
  db: Firestore;
  profiles: Map<string, string[]>;
  userIds: readonly string[];
  stops: readonly OpenDriverStop[];
  driverIds: readonly string[];
}): void {
  for (const userId of new Set(input.userIds.filter(Boolean))) {
    let next = input.profiles.get(userId) ?? [];
    for (const driverId of input.driverIds) {
      if (!driverId) continue;
      next = nextActiveDriverIds(next, driverId, userStillNeedsDriver(userId, driverId, input.stops));
    }
    const current = input.profiles.get(userId) ?? [];
    if (sameIds(current, next)) continue;
    input.tx.set(input.db.doc(privateProfilePath(userId)), { activeDriverIds: next }, { merge: true });
  }
}

function readBranchId(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const branchId = (data as { branchId?: unknown }).branchId;
  if (typeof branchId !== 'string' || !BRANCH_SLUG.test(branchId)) {
    throw new HttpsError('invalid-argument', 'ระบุสาขาของรอบรถ');
  }
  return branchId;
}

function orderBranchId(data: DocumentData | undefined): string | null {
  return typeof data?.branchId === 'string' && data.branchId ? data.branchId : null;
}

async function dispatcherFor(uid: string, token: object | undefined, branchId: string): Promise<void> {
  const snap = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const roles = snap.get('roles');
  const list = Array.isArray(roles) ? roles : [];
  const allowed = canDispatchBranch({
    isHqAdmin: await callerIsPurgeAdmin(uid, token),
    isStaff: list.includes('staff'),
    isBranchAdmin: list.includes('branch_admin'),
    assignedBranchId: typeof snap.get('assignedBranchId') === 'string' ? snap.get('assignedBranchId') as string : null,
    branchId,
  });
  if (!allowed) throw new HttpsError('permission-denied', 'จัดรอบรถได้เฉพาะสาขาของตัวเอง');
}

async function assertCrewOnBranch(
  tx: Transaction,
  db: Firestore,
  uid: string,
  token: object | undefined,
  tripBranchId: string,
  orderBranchIds: readonly (string | null)[],
  driverId: string,
): Promise<void> {
  const driverSnap = await tx.get(db.collection(collectionNames.users).doc(driverId));
  const roles = driverSnap.get('roles');
  const decision = deliveryTripBranchDecision({
    branchId: tripBranchId,
    orderBranchIds,
    driverAssignedBranchId: typeof driverSnap.get('assignedBranchId') === 'string'
      ? driverSnap.get('assignedBranchId') as string
      : null,
    driverIsHqAdmin: await callerIsPurgeAdmin(uid, token) || (Array.isArray(roles) && roles.includes('admin')),
  });
  if (!decision.ok) throw new HttpsError('permission-denied', decision.message);
}

export const createOrUpdateDeliveryTrip = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const branchId = readBranchId(request.data);
  await dispatcherFor(uid, request.auth?.token, branchId);
  const parsed = readTripPlan(request.data);
  if (!parsed.ok) throw new HttpsError('invalid-argument', parsed.message);
  const plan: TripPlan = parsed.plan;
  const db = getFirestore();
  const tripRef = plan.tripId
    ? db.collection(collectionNames.deliveryTrips).doc(plan.tripId)
    : db.collection(collectionNames.deliveryTrips).doc();

  await db.runTransaction(async (tx) => {
    const tripSnap = await tx.get(tripRef);
    if (plan.tripId && !tripSnap.exists) throw new HttpsError('not-found', 'ไม่พบทริป');
    if (tripSnap.exists && tripSnap.get('status') !== 'PLANNED') {
      throw new HttpsError('failed-precondition', 'แก้รอบรถได้เฉพาะสถานะที่ยังไม่ออกวิ่ง');
    }
    const previousIds = tripSnap.exists && Array.isArray(tripSnap.get('orderIds'))
      ? tripSnap.get('orderIds').filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const removedIds = previousIds.filter((id: string) => !plan.orderIds.includes(id));
    const orderIds = [...new Set([...plan.orderIds, ...removedIds])];
    const orderSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    for (const orderId of orderIds) {
      orderSnaps.set(orderId, await tx.get(db.collection(collectionNames.orders).doc(orderId)));
    }
    const productSnaps = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    for (const orderId of plan.orderIds) {
      const order = orderSnaps.get(orderId);
      const productId = textId(order?.get('productId'));
      if (productId && !productSnaps.has(productId)) {
        productSnaps.set(productId, await tx.get(db.collection(collectionNames.products).doc(productId)));
      }
    }
    const driverSnap = await tx.get(db.collection(collectionNames.users).doc(plan.driverId));
    const oldDriverId = tripSnap.exists ? textId(tripSnap.get('driverId')) : '';
    const accessStops = [
      ...(await driverTripStops(tx, db, plan.driverId)).filter((stop) => stop.tripId !== tripRef.id),
      ...(oldDriverId && oldDriverId !== plan.driverId
        ? (await driverTripStops(tx, db, oldDriverId)).filter((stop) => stop.tripId !== tripRef.id)
        : []),
    ];

    const roles = driverSnap.get('roles');
    if (!driverSnap.exists || !Array.isArray(roles) || (!roles.includes('driver') && !roles.includes('admin'))) {
      throw new HttpsError('failed-precondition', 'คนขับต้องมีบทบาท driver หรือ admin');
    }
    if (tripSnap.exists && textId(tripSnap.get('branchId')) && textId(tripSnap.get('branchId')) !== branchId) {
      throw new HttpsError('failed-precondition', 'ย้ายรอบรถข้ามสาขาไม่ได้');
    }

    const orders = new Map<string, DocumentData>();
    for (const orderId of plan.orderIds) {
      const snap = orderSnaps.get(orderId);
      if (!snap?.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์ที่เลือก');
      const data = snap.data() ?? {};
      const tripId = data.deliveryTripId === null || data.deliveryTripId === undefined ? null : textId(data.deliveryTripId);
      const assignable = (data.status === 'PAID' && (tripId === null || tripId === tripRef.id))
        || (data.status === 'ASSIGNED_TRIP' && tripId === tripRef.id);
      if (!assignable) throw new HttpsError('failed-precondition', 'จัดรอบได้เฉพาะออเดอร์ที่ชำระแล้วและยังไม่ถูกจัดเข้าคันอื่น');
      if (!textId(data.buyerId) || !textId(data.sellerId)) throw new HttpsError('failed-precondition', 'ออเดอร์ไม่มีผู้ซื้อหรือผู้ขาย');
      const product = productSnaps.get(textId(data.productId));
      if (!product?.exists || product.get('status') !== 'SOLD') {
        throw new HttpsError('failed-precondition', 'สินค้าต้องอยู่ในสถานะขายแล้ว');
      }
      orders.set(orderId, data);
    }
    const crew = deliveryTripBranchDecision({
      branchId,
      orderBranchIds: plan.orderIds.map((orderId) => orderBranchId(orders.get(orderId))),
      driverAssignedBranchId: typeof driverSnap.get('assignedBranchId') === 'string'
        ? driverSnap.get('assignedBranchId') as string
        : null,
      driverIsHqAdmin: roles.includes('admin'),
    });
    if (!crew.ok) throw new HttpsError('failed-precondition', crew.message);
    for (const orderId of removedIds) {
      const snap = orderSnaps.get(orderId);
      if (!snap?.exists || snap.get('deliveryTripId') !== tripRef.id) continue;
      if (snap.get('status') !== 'ASSIGNED_TRIP') {
        throw new HttpsError('failed-precondition', 'ออเดอร์นี้เริ่มงานแล้ว เอาออกจากรอบไม่ได้');
      }
    }

    const stops: DeliveryStop[] = plan.stops.map((stop, sequence) => {
      const order = orders.get(stop.orderId);
      const userId = stop.kind === 'PICKUP' ? textId(order?.sellerId) : textId(order?.buyerId);
      return {
        orderId: stop.orderId,
        kind: stop.kind,
        userId,
        sequence,
        status: 'PENDING',
        note: null,
        proofImageUrls: [],
      };
    });
    const participantIds = [...new Set(stops.map((stop) => stop.userId))];
    const affected = new Set<string>(participantIds);
    for (const orderId of removedIds) {
      const snap = orderSnaps.get(orderId);
      affected.add(textId(snap?.get('buyerId')));
      affected.add(textId(snap?.get('sellerId')));
    }
    if (tripSnap.exists) {
      for (const stop of readStops(tripSnap.get('stops'))) affected.add(stop.userId);
    }
    const profiles = new Map<string, string[]>();
    for (const userId of affected) {
      if (!userId) continue;
      const profile = await tx.get(db.doc(privateProfilePath(userId)));
      const ids = profile.get('activeDriverIds');
      profiles.set(userId, Array.isArray(ids) ? ids.filter((id: unknown): id is string => typeof id === 'string') : []);
    }
    const nowIso = new Date().toISOString();
    const createdAt = tripSnap.exists && typeof tripSnap.get('createdAt') === 'string' ? tripSnap.get('createdAt') : nowIso;
    tx.set(tripRef, {
      branchId,
      driverId: plan.driverId,
      tripDate: plan.tripDate,
      vehiclePlate: plan.vehiclePlate,
      status: 'PLANNED',
      orderIds: plan.orderIds,
      participantIds,
      stops,
      pod: { photoUrl: null, confirmedAt: null },
      imagesPurgedAt: null,
      createdAt,
      updatedAt: nowIso,
    });

    for (const orderId of plan.orderIds) {
      const order = orders.get(orderId);
      const productId = textId(order?.productId);
      tx.update(db.collection(collectionNames.orders).doc(orderId), {
        status: 'ASSIGNED_TRIP',
        deliveryTripId: tripRef.id,
        driverId: plan.driverId,
        productPhotoUrls: catalogPhotos(productSnaps.get(productId)?.data()),
        updatedAt: nowIso,
      });
    }
    for (const orderId of removedIds) {
      const snap = orderSnaps.get(orderId);
      if (!snap?.exists || snap.get('deliveryTripId') !== tripRef.id || snap.get('status') !== 'ASSIGNED_TRIP') continue;
      tx.update(snap.ref, {
        status: 'PAID',
        deliveryTripId: null,
        driverId: null,
        productPhotoUrls: [],
        updatedAt: nowIso,
      });
    }

    writeDriverGrants({
      tx,
      db,
      profiles,
      userIds: [...affected],
      stops: [...accessStops, ...asOpenStops(tripRef.id, plan.driverId, 'PLANNED', stops)],
      driverIds: [plan.driverId, oldDriverId],
    });
  });

  return { tripId: tripRef.id };
});

export const startDeliveryTrip = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const tripId = readTripId(request.data);
  const db = getFirestore();
  const tripRef = db.collection(collectionNames.deliveryTrips).doc(tripId);
  await db.runTransaction(async (tx) => {
    const trip = await tx.get(tripRef);
    if (!trip.exists) throw new HttpsError('not-found', 'ไม่พบทริป');
    await assertAssignedDriver(uid, request.auth?.token, textId(trip.get('driverId')));
    const orderIds = Array.isArray(trip.get('orderIds'))
      ? trip.get('orderIds').filter((id: unknown): id is string => typeof id === 'string')
      : [];
    const orderBranchIds: (string | null)[] = [];
    for (const orderId of orderIds) {
      const order = await tx.get(db.collection(collectionNames.orders).doc(orderId));
      orderBranchIds.push(orderBranchId(order.data()));
    }
    await assertCrewOnBranch(tx, db, uid, request.auth?.token, textId(trip.get('branchId')), orderBranchIds, textId(trip.get('driverId')));
    const status = trip.get('status');
    if (status === 'IN_PROGRESS') return;
    if (status !== 'PLANNED') throw new HttpsError('failed-precondition', 'เริ่มงานได้เฉพาะรอบที่ยังไม่ออกวิ่ง');
    tx.update(tripRef, { status: 'IN_PROGRESS', updatedAt: new Date().toISOString() });
  });
  return { tripId, status: 'IN_PROGRESS' };
});

async function loadTripOrder(tx: Transaction, db: Firestore, tripId: string, orderId: string) {
  const tripRef = db.collection(collectionNames.deliveryTrips).doc(tripId);
  const orderRef = db.collection(collectionNames.orders).doc(orderId);
  const trip = await tx.get(tripRef);
  const order = await tx.get(orderRef);
  if (!trip.exists) throw new HttpsError('not-found', 'ไม่พบทริป');
  if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
  if (order.get('deliveryTripId') !== tripId) throw new HttpsError('failed-precondition', 'ออเดอร์นี้ไม่ได้อยู่ในรอบรถนี้');
  return { tripRef, orderRef, trip, order };
}

export const confirmPickup = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const pepper = readPepper();
  const { tripId, orderId } = readPair(request.data);
  const proofs = readProofs(request.data, tripId, orderId, 'pickup', PICKUP_PROOF_MIN, PICKUP_PROOF_MAX);
  const note = cleanNote(request.data && typeof request.data === 'object' ? (request.data as { note?: unknown }).note : null, false);
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const { tripRef, orderRef, trip, order } = await loadTripOrder(tx, db, tripId, orderId);
    await assertAssignedDriver(uid, request.auth?.token, textId(trip.get('driverId')));
    await assertCrewOnBranch(tx, db, uid, request.auth?.token, textId(trip.get('branchId')), [orderBranchId(order.data())], textId(trip.get('driverId')));
    if (trip.get('status') !== 'IN_PROGRESS') throw new HttpsError('failed-precondition', 'กดเริ่มวิ่งงานก่อนรับของ');
    if (order.get('status') !== 'ASSIGNED_TRIP') throw new HttpsError('failed-precondition', 'รับของได้เฉพาะออเดอร์ที่จัดรอบแล้ว');
    const stops = readStops(trip.get('stops'));
    const pickup = stops.find((stop) => stop.orderId === orderId && stop.kind === 'PICKUP');
    if (!pickup || pickup.status !== 'PENDING') throw new HttpsError('failed-precondition', 'จุดรับของนี้ปิดงานแล้ว');
    const code = generateDeliveryOtp();
    const nowIso = new Date().toISOString();
    const nextStops = stops.map((stop) => (
      stop.orderId === orderId && stop.kind === 'PICKUP'
        ? { ...stop, status: 'DONE' as const, note, proofImageUrls: proofs }
        : stop
    ));
    tx.update(tripRef, { stops: nextStops, updatedAt: nowIso });
    tx.update(orderRef, {
      status: 'PICKED_UP',
      deliveryOtpHash: hashDeliveryOtp(code, pepper),
      deliveryOtpAttempts: 0,
      updatedAt: nowIso,
    });
    tx.set(db.doc(deliveryOtpPath(orderId)), { code, createdAt: nowIso });
  });
  return { orderId, status: 'PICKED_UP' };
});

export const rejectPickup = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const { tripId, orderId } = readPair(request.data);
  const proofs = readProofs(request.data, tripId, orderId, 'pickup', PICKUP_PROOF_MIN, PICKUP_PROOF_MAX);
  const reason = cleanNote(request.data && typeof request.data === 'object' ? (request.data as { reason?: unknown }).reason : null, true);
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const { tripRef, orderRef, trip, order } = await loadTripOrder(tx, db, tripId, orderId);
    const driverId = textId(trip.get('driverId'));
    await assertAssignedDriver(uid, request.auth?.token, driverId);
    await assertCrewOnBranch(tx, db, uid, request.auth?.token, textId(trip.get('branchId')), [orderBranchId(order.data())], driverId);
    if (trip.get('status') !== 'IN_PROGRESS') throw new HttpsError('failed-precondition', 'กดเริ่มวิ่งงานก่อน');
    if (order.get('status') !== 'ASSIGNED_TRIP') throw new HttpsError('failed-precondition', 'ปฏิเสธรับของได้ก่อนปิดงานรับของ');
    const stops = readStops(trip.get('stops'));
    const pickup = stops.find((stop) => stop.orderId === orderId && stop.kind === 'PICKUP');
    if (!pickup || pickup.status !== 'PENDING') throw new HttpsError('failed-precondition', 'จุดรับของนี้ปิดงานแล้ว');
    const nextStops = stops.map((stop) => {
      if (stop.orderId !== orderId) return stop;
      if (stop.kind === 'PICKUP') return { ...stop, status: 'REJECTED' as const, note: reason, proofImageUrls: proofs };
      return { ...stop, status: 'REJECTED' as const };
    });
    const tripStatus = nextStops.every((stop) => stop.status === 'DONE' || stop.status === 'REJECTED')
      ? 'COMPLETED'
      : 'IN_PROGRESS';
    const nowIso = new Date().toISOString();
    const buyerId = textId(order.get('buyerId'));
    const sellerId = textId(order.get('sellerId'));
    const profiles = new Map<string, string[]>();
    for (const userId of [buyerId, sellerId]) {
      const profile = await tx.get(db.doc(privateProfilePath(userId)));
      const ids = profile.get('activeDriverIds');
      profiles.set(userId, Array.isArray(ids) ? ids.filter((id: unknown): id is string => typeof id === 'string') : []);
    }
    const otherStops = (await driverTripStops(tx, db, driverId)).filter((stop) => stop.tripId !== tripId);
    tx.update(tripRef, { stops: nextStops, status: tripStatus, updatedAt: nowIso });
    tx.update(orderRef, {
      status: 'PICKUP_REJECTED',
      updatedAt: nowIso,
    });
    writeDriverGrants({
      tx,
      db,
      profiles,
      userIds: [buyerId, sellerId],
      stops: [...otherStops, ...asOpenStops(tripId, driverId, tripStatus, nextStops)],
      driverIds: [driverId],
    });
  });
  return { orderId, status: 'PICKUP_REJECTED' };
});

export const confirmDeliveryPod = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const pepper = readPepper();
  const { tripId, orderId } = readPair(request.data);
  const proofs = readProofs(request.data, tripId, orderId, 'dropoff', DROPOFF_PROOF_MIN, DROPOFF_PROOF_MAX);
  const note = cleanNote(request.data && typeof request.data === 'object' ? (request.data as { note?: unknown }).note : null, false);
  const otpCode = request.data && typeof request.data === 'object' ? (request.data as { otpCode?: unknown }).otpCode : '';
  if (typeof otpCode !== 'string' || !/^\d{4}$/.test(otpCode)) {
    throw new HttpsError('invalid-argument', 'กรอกรหัสยืนยัน 4 หลัก');
  }
  const db = getFirestore();
  const result = await db.runTransaction(async (tx) => {
    const { tripRef, orderRef, trip, order } = await loadTripOrder(tx, db, tripId, orderId);
    const rulesSnap = await tx.get(db.doc(businessRulesPath()));
    const driverId = textId(trip.get('driverId'));
    await assertAssignedDriver(uid, request.auth?.token, driverId);
    await assertCrewOnBranch(tx, db, uid, request.auth?.token, textId(trip.get('branchId')), [orderBranchId(order.data())], driverId);
    if (trip.get('status') !== 'IN_PROGRESS') throw new HttpsError('failed-precondition', 'รอบรถนี้ยังไม่พร้อมส่งมอบ');
    if (order.get('status') !== 'PICKED_UP') throw new HttpsError('failed-precondition', 'ส่งมอบได้หลังรับของแล้ว');
    const attempts = typeof order.get('deliveryOtpAttempts') === 'number' ? order.get('deliveryOtpAttempts') : 0;
    if (attempts >= OTP_LOCK) return { ok: false as const, message: 'รหัสถูกระงับหลังกรอกผิดหลายครั้ง' };
    const stops = readStops(trip.get('stops'));
    const pickup = stops.find((stop) => stop.orderId === orderId && stop.kind === 'PICKUP');
    const dropoff = stops.find((stop) => stop.orderId === orderId && stop.kind === 'DROPOFF');
    if (!pickup || pickup.status !== 'DONE' || !dropoff || dropoff.status !== 'PENDING') {
      throw new HttpsError('failed-precondition', 'จุดส่งของนี้ยังไม่พร้อม');
    }
    const hash = textId(order.get('deliveryOtpHash'));
    if (!deliveryOtpMatches(otpCode, hash, pepper)) {
      tx.update(orderRef, { deliveryOtpAttempts: attempts + 1, updatedAt: new Date().toISOString() });
      return { ok: false as const, message: 'รหัสยืนยันไม่ถูกต้อง' };
    }
    const nextStops = stops.map((stop) => (
      stop.orderId === orderId && stop.kind === 'DROPOFF'
        ? { ...stop, status: 'DONE' as const, note, proofImageUrls: proofs }
        : stop
    ));
    const tripStatus = nextStops.every((stop) => stop.status === 'DONE' || stop.status === 'REJECTED')
      ? 'COMPLETED'
      : 'IN_PROGRESS';
    const nowIso = new Date().toISOString();
    const buyerId = textId(order.get('buyerId'));
    const sellerId = textId(order.get('sellerId'));
    const profiles = new Map<string, string[]>();
    for (const userId of [buyerId, sellerId]) {
      const profile = await tx.get(db.doc(privateProfilePath(userId)));
      const ids = profile.get('activeDriverIds');
      profiles.set(userId, Array.isArray(ids) ? ids.filter((id: unknown): id is string => typeof id === 'string') : []);
    }
    const otherStops = (await driverTripStops(tx, db, driverId)).filter((stop) => stop.tripId !== tripId);
    const sellerPublic = await tx.get(db.collection(collectionNames.users).doc(sellerId));
    const claimDeadlineAt = claimDeadlineFromDelivery(
      nowIso,
      parseBusinessRules(rulesSnap.data()).claimWindowHours,
    );
    tx.update(tripRef, { stops: nextStops, status: tripStatus, updatedAt: nowIso });
    tx.update(orderRef, {
      status: 'DELIVERED',
      deliveredAt: nowIso,
      claimDeadlineAt,
      payoutEligibleAt: claimDeadlineAt,
      claim: emptyOrderClaim(),
      deliveryOtpAttempts: 0,
      updatedAt: nowIso,
    });
    tx.delete(db.doc(deliveryOtpPath(orderId)));
    if (sellerPublic.exists) {
      tx.set(sellerPublic.ref, {
        sellerStats: recordCompletedSale(readSellerStats(sellerPublic.get('sellerStats'))),
        updatedAt: nowIso,
      }, { merge: true });
    }
    writeDriverGrants({
      tx,
      db,
      profiles,
      userIds: [buyerId, sellerId],
      stops: [...otherStops, ...asOpenStops(tripId, driverId, tripStatus, nextStops)],
      driverIds: [driverId],
    });
    return { ok: true as const };
  });
  if (!result.ok) throw new HttpsError('invalid-argument', result.message);
  return { orderId, status: 'DELIVERED' };
});

export const getMyOrderDeliveryOtp = onCall(callOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  const orderId = readOrderId(request.data);
  const db = getFirestore();
  const order = await db.collection(collectionNames.orders).doc(orderId).get();
  if (!order.exists) throw new HttpsError('not-found', 'ไม่พบออเดอร์');
  if (order.get('buyerId') !== uid) throw new HttpsError('permission-denied', 'เฉพาะผู้ซื้อของออเดอร์นี้');
  if (order.get('status') !== 'PICKED_UP') throw new HttpsError('failed-precondition', 'รหัสยืนยันแสดงเมื่อคนขับรับของแล้ว');
  const secret = await db.doc(deliveryOtpPath(orderId)).get();
  const code = secret.get('code');
  if (!secret.exists || typeof code !== 'string' || !/^\d{4}$/.test(code)) {
    throw new HttpsError('failed-precondition', 'ยังไม่มีรหัสยืนยัน');
  }
  return { code };
});

function readPair(data: unknown): { tripId: string; orderId: string } {
  return { tripId: readTripId(data), orderId: readOrderId(data) };
}
