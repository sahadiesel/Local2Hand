import { getFirestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  DEFAULT_MEDIA_RETENTION_DAYS,
  collectionNames,
  pathsSafeToDelete,
  productPurgeAnchorMs,
  productPurgePaths,
  retentionDaysAllowed,
  tripPurgePaths,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';
import { readStops } from './services/tripPlan';

const MEDIA_BUCKET = 'local2hand-131269.firebasestorage.app';
const listOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 60 };
const purgeOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 120 };
const ID = /^[A-Za-z0-9_-]{1,128}$/;

interface ProductCandidate {
  id: string;
  title: string;
  status: string;
  orderId: string | null;
  orderStatus: string | null;
  fileCount: number;
  paths: string[];
  anchorAt: string;
}

interface TripCandidate {
  id: string;
  tripDate: string;
  status: string;
  fileCount: number;
  paths: string[];
  anchorAt: string;
}

function requireUid(uid: string | undefined): string {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  return uid;
}

function millis(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function httpsUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'));
}

function readRetention(data: unknown): { days: number; testMode: boolean } {
  const raw = data && typeof data === 'object' ? data as { retentionDays?: unknown; testMode?: unknown } : {};
  const testMode = raw.testMode === true;
  const days = raw.retentionDays === undefined ? DEFAULT_MEDIA_RETENTION_DAYS : raw.retentionDays;
  if (typeof days !== 'number' || !retentionDaysAllowed(days, testMode)) {
    throw new HttpsError(
      'invalid-argument',
      testMode
        ? 'จำนวนวันต้องเป็นจำนวนเต็ม 0 ถึง 3650'
        : 'จำนวนวันต้องอย่างน้อย 30 วัน เปิดโหมดทดสอบถ้าต้องการดูรายการที่อายุน้อยกว่านั้น',
    );
  }
  return { days, testMode };
}

function readIdList(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !ID.test(id))) {
    throw new HttpsError('invalid-argument', 'รหัสที่เลือกไม่ถูกต้อง');
  }
  return value;
}

function orderRank(status: string): number {
  if (status === 'DELIVERED' || status === 'SETTLED') return 4;
  if (status === 'PICKUP_REJECTED') return 3;
  if (status === 'CANCELLED') return 2;
  return 1;
}

function pickOrder(docs: QueryDocumentSnapshot[]): QueryDocumentSnapshot | null {
  const sorted = [...docs].sort((left, right) => orderRank(String(right.get('status'))) - orderRank(String(left.get('status'))));
  return sorted[0] ?? null;
}

async function loadCandidates(nowMs: number, retentionDays: number): Promise<{ products: ProductCandidate[]; trips: TripCandidate[] }> {
  const db = getFirestore();
  const productSnap = await db.collection(collectionNames.products)
    .where('status', 'in', ['SOLD', 'REJECTED', 'REMOVED'])
    .limit(200)
    .get();
  const products: ProductCandidate[] = [];
  for (const doc of productSnap.docs) {
    const reservedOrderId = typeof doc.get('reservedOrderId') === 'string' ? doc.get('reservedOrderId') : '';
    let order: QueryDocumentSnapshot | null = null;
    if (reservedOrderId) {
      const snap = await db.collection(collectionNames.orders).doc(reservedOrderId).get();
      if (snap.exists) order = snap as QueryDocumentSnapshot;
    }
    if (!order) {
      const found = await db.collection(collectionNames.orders).where('productId', '==', doc.id).limit(5).get();
      order = pickOrder(found.docs);
    }
    const orderStatus = order ? String(order.get('status') ?? '') : null;
    const anchorMs = productPurgeAnchorMs({
      productStatus: String(doc.get('status') ?? ''),
      productUpdatedAtMs: millis(doc.get('updatedAt')),
      orderStatus,
      deliveredAtMs: order ? millis(order.get('deliveredAt')) : null,
      orderUpdatedAtMs: order ? millis(order.get('updatedAt')) : null,
    });
    const paths = productPurgePaths({
      productStatus: String(doc.get('status') ?? ''),
      orderStatus,
      imagesPurgedAt: typeof doc.get('imagesPurgedAt') === 'string' ? doc.get('imagesPurgedAt') : null,
      photoUrls: httpsUrls(doc.get('photoUrls')),
      anchorMs,
      nowMs,
      retentionDays,
    });
    if (!paths) continue;
    products.push({
      id: doc.id,
      title: typeof doc.get('title') === 'string' && doc.get('title').trim() ? doc.get('title').trim() : 'สินค้า',
      status: String(doc.get('status')),
      orderId: order ? order.id : null,
      orderStatus,
      fileCount: paths.length,
      paths,
      anchorAt: new Date(anchorMs ?? nowMs).toISOString(),
    });
  }

  const tripSnap = await db.collection(collectionNames.deliveryTrips)
    .where('status', 'in', ['COMPLETED', 'CANCELLED'])
    .limit(200)
    .get();
  const trips: TripCandidate[] = [];
  for (const doc of tripSnap.docs) {
    const proofUrls = readStops(doc.get('stops')).flatMap((stop) => stop.proofImageUrls);
    const pod = doc.get('pod');
    if (pod && typeof pod === 'object' && typeof (pod as { photoUrl?: unknown }).photoUrl === 'string') {
      proofUrls.push((pod as { photoUrl: string }).photoUrl);
    }
    const anchorMs = millis(doc.get('updatedAt'));
    const paths = tripPurgePaths({
      tripStatus: String(doc.get('status') ?? ''),
      imagesPurgedAt: typeof doc.get('imagesPurgedAt') === 'string' ? doc.get('imagesPurgedAt') : null,
      proofUrls: httpsUrls(proofUrls),
      anchorMs,
      nowMs,
      retentionDays,
    });
    if (!paths) continue;
    trips.push({
      id: doc.id,
      tripDate: typeof doc.get('tripDate') === 'string' ? doc.get('tripDate') : '',
      status: String(doc.get('status')),
      fileCount: paths.length,
      paths,
      anchorAt: new Date(anchorMs ?? nowMs).toISOString(),
    });
  }
  return { products, trips };
}

function present(products: ProductCandidate[], trips: TripCandidate[]) {
  return {
    products: products.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      orderId: row.orderId,
      orderStatus: row.orderStatus,
      fileCount: row.fileCount,
      anchorAt: row.anchorAt,
    })),
    trips: trips.map((row) => ({
      id: row.id,
      tripDate: row.tripDate,
      status: row.status,
      fileCount: row.fileCount,
      anchorAt: row.anchorAt,
    })),
  };
}

async function deletePaths(paths: string[]): Promise<number> {
  // pathsSafeToDelete throws for payout_slips, refund_slips, order_slips, kyc_docs, and claim_evidence.
  const safe = pathsSafeToDelete(paths);
  const bucket = getStorage().bucket(MEDIA_BUCKET);
  let deleted = 0;
  for (const path of safe) {
    const file = bucket.file(path);
    const [exists] = await file.exists();
    if (!exists) continue;
    await file.delete();
    deleted += 1;
  }
  return deleted;
}

export const listPurgeableMedia = onCall(listOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  if (!(await callerIsPurgeAdmin(uid, request.auth?.token))) {
    throw new HttpsError('permission-denied', 'เฉพาะแอดมิน');
  }
  const retention = readRetention(request.data);
  const catalog = await loadCandidates(Date.now(), retention.days);
  return { retentionDays: retention.days, testMode: retention.testMode, ...present(catalog.products, catalog.trips) };
});

export const purgeOldMedia = onCall(purgeOptions, async (request) => {
  const uid = requireUid(request.auth?.uid);
  if (!(await callerIsPurgeAdmin(uid, request.auth?.token))) {
    throw new HttpsError('permission-denied', 'เฉพาะแอดมิน');
  }
  const retention = readRetention(request.data);
  const raw = request.data && typeof request.data === 'object' ? request.data as { purgeAll?: unknown; productIds?: unknown; tripIds?: unknown } : {};
  const purgeAll = raw.purgeAll === true;
  const productIds = new Set(readIdList(raw.productIds));
  const tripIds = new Set(readIdList(raw.tripIds));
  if (!purgeAll && productIds.size === 0 && tripIds.size === 0) {
    throw new HttpsError('invalid-argument', 'เลือกอย่างน้อย 1 รายการ');
  }
  const catalog = await loadCandidates(Date.now(), retention.days);
  const products = purgeAll ? catalog.products : catalog.products.filter((item) => productIds.has(item.id));
  const trips = purgeAll ? catalog.trips : catalog.trips.filter((item) => tripIds.has(item.id));
  const db = getFirestore();
  const nowIso = new Date().toISOString();
  let deletedFiles = 0;
  let purgedProducts = 0;
  let purgedTrips = 0;

  for (const item of products) {
    let safe: string[];
    try {
      safe = pathsSafeToDelete(item.paths);
    } catch {
      continue;
    }
    deletedFiles += await deletePaths(safe);
    await db.collection(collectionNames.products).doc(item.id).update({
      photoUrls: [],
      imagesPurgedAt: nowIso,
      updatedAt: nowIso,
    });
    if (item.orderId) {
      const orderRef = db.collection(collectionNames.orders).doc(item.orderId);
      const order = await orderRef.get();
      if (order.exists) {
        await orderRef.update({
          productPhotoUrl: null,
          productPhotoUrls: [],
          imagesPurgedAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
    purgedProducts += 1;
  }

  for (const item of trips) {
    let safe: string[];
    try {
      safe = pathsSafeToDelete(item.paths);
    } catch {
      continue;
    }
    deletedFiles += await deletePaths(safe);
    const tripRef = db.collection(collectionNames.deliveryTrips).doc(item.id);
    const trip = await tripRef.get();
    if (!trip.exists) continue;
    const pod = trip.get('pod');
    const confirmedAt = pod && typeof pod === 'object' && typeof (pod as { confirmedAt?: unknown }).confirmedAt === 'string'
      ? (pod as { confirmedAt: string }).confirmedAt
      : null;
    await tripRef.update({
      stops: readStops(trip.get('stops')).map((stop) => ({ ...stop, proofImageUrls: [] })),
      pod: { photoUrl: null, confirmedAt },
      imagesPurgedAt: nowIso,
      updatedAt: nowIso,
    });
    purgedTrips += 1;
  }

  return { deletedFiles, products: purgedProducts, trips: purgedTrips };
});
