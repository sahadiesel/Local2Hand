import { v1 } from '@google-cloud/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  SUPER_ADMIN_EMAIL,
  backupBucketDecision,
  collectionNames,
  firestoreBackupPrefix,
  headquartersFinanceDenial,
  type BackupTrigger,
} from '@local2hand/shared';
import './admin';
import { callerIsPurgeAdmin } from './auth';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 540 };
const scheduleOptions = {
  schedule: '0 3 * * *',
  timeZone: 'Asia/Bangkok',
  region: 'asia-southeast1' as const,
  timeoutSeconds: 540,
};

function projectId(): string {
  const direct = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
  if (direct) return direct;
  const raw = process.env.FIREBASE_CONFIG;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    } catch {
      // The fallback below is the Firebase project id from ARCHITECTURE.md.
    }
  }
  return 'local2hand-131269';
}

function skipReason(message: string): string {
  if (message === 'BACKUP_BUCKET_URI is not set') {
    return 'ยังไม่ได้ตั้งค่า BACKUP_BUCKET_URI ระบบข้ามการสำรองข้อมูล';
  }
  return 'BACKUP_BUCKET_URI ต้องเป็นที่อยู่ gs://';
}

async function requireFinanceAdmin(uid: string | undefined, token: object | undefined): Promise<void> {
  if (!uid) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  const isHqAdmin = await callerIsPurgeAdmin(uid, token);
  const snap = await getFirestore().collection(collectionNames.users).doc(uid).get();
  const roles = snap.get('roles');
  const denial = headquartersFinanceDenial({
    isHqAdmin,
    isBranchAdmin: Array.isArray(roles) && roles.includes('branch_admin'),
  });
  if (denial) throw new HttpsError('permission-denied', denial);
}

async function runFirestoreBackup(triggeredBy: BackupTrigger): Promise<{
  skipped: boolean;
  reason?: string;
  backupId?: string;
  status?: 'SUCCESS' | 'FAILED';
  outputUriPrefix?: string | null;
  errorMessage?: string | null;
}> {
  const decision = backupBucketDecision(process.env.BACKUP_BUCKET_URI);
  if (!decision.ok) {
    const reason = skipReason(decision.message);
    console.log('firestore backup skipped', { triggeredBy, reason });
    return { skipped: true, reason };
  }
  const collections = Object.values(collectionNames);
  const outputUriPrefix = firestoreBackupPrefix(decision.bucketUri, new Date());
  const db = getFirestore();
  try {
    const client = new v1.FirestoreAdminClient();
    const [operation] = await client.exportDocuments({
      name: client.databasePath(projectId(), '(default)'),
      outputUriPrefix,
      collectionIds: [...collections],
    });
    await operation.promise();
    const ref = db.collection(collectionNames.systemBackups).doc();
    await ref.set({
      status: 'SUCCESS',
      outputUriPrefix,
      collections,
      triggeredBy,
      errorMessage: null,
      createdAt: new Date().toISOString(),
    });
    return { skipped: false, backupId: ref.id, status: 'SUCCESS', outputUriPrefix, errorMessage: null };
  } catch (cause) {
    const errorMessage = (cause instanceof Error ? cause.message : 'สำรองข้อมูลไม่สำเร็จ').slice(0, 500);
    const ref = db.collection(collectionNames.systemBackups).doc();
    await ref.set({
      status: 'FAILED',
      outputUriPrefix,
      collections,
      triggeredBy,
      errorMessage,
      createdAt: new Date().toISOString(),
    });
    console.error('firestore backup failed', { triggeredBy, errorMessage });
    return { skipped: false, backupId: ref.id, status: 'FAILED', outputUriPrefix, errorMessage };
  }
}

/** Daily 03:00 Asia/Bangkok. An empty BACKUP_BUCKET_URI skips the export. */
export const scheduledFirestoreBackup = onSchedule(scheduleOptions, async () => {
  const result = await runFirestoreBackup('SCHEDULED');
  console.log('scheduledFirestoreBackup', result);
});

export const runFirestoreBackupNow = onCall(callOptions, async (request) => {
  await requireFinanceAdmin(request.auth?.uid, request.auth?.token);
  return runFirestoreBackup('MANUAL');
});

/** Removes one backup history row. The files in the backup bucket stay. */
export const deleteSystemBackup = onCall(callOptions, async (request) => {
  const email = request.auth?.token && 'email' in request.auth.token && typeof request.auth.token.email === 'string'
    ? request.auth.token.email.trim().toLowerCase()
    : '';
  if (email !== SUPER_ADMIN_EMAIL) throw new HttpsError('permission-denied', 'เฉพาะซูเปอร์แอดมินลบประวัติสำรองได้');
  const backupId = request.data && typeof request.data === 'object' && 'backupId' in request.data
    ? request.data.backupId
    : '';
  if (typeof backupId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(backupId)) {
    throw new HttpsError('invalid-argument', 'ไม่พบรายการ');
  }
  const ref = getFirestore().collection(collectionNames.systemBackups).doc(backupId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'ไม่พบรายการ');
  await ref.delete();
  return { backupId };
});
