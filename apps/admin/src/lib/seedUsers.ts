import { doc, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  collectionNames,
  emptyVerificationDocs,
  type UserPublicProfile,
  type UserRole,
  type VerificationDocs,
  type VerificationStatus,
} from '@local2hand/shared';
import type { Firestore } from 'firebase/firestore';
import type { FirebaseStorage } from 'firebase/storage';

type Seed = {
  id: string;
  name: string;
  roles: UserRole[];
  status: VerificationStatus | null;
  reason: string | null;
  color: string;
};

const SEEDS: Seed[] = [
  { id: 'seed-pending-seller', name: 'สมชาย รอตรวจ', roles: ['seller', 'buyer'], status: 'PENDING', reason: null, color: '#F4C95D' },
  { id: 'seed-staff', name: 'วิภา พนักงาน', roles: ['staff', 'buyer'], status: 'APPROVED', reason: null, color: '#8ECAE6' },
  { id: 'seed-driver', name: 'อนันต์ คนขับ', roles: ['driver', 'buyer'], status: 'APPROVED', reason: null, color: '#95D5B2' },
  { id: 'seed-buyer', name: 'มานี ผู้ซื้อ', roles: ['buyer'], status: null, reason: null, color: '#D8E2DC' },
  { id: 'seed-rejected', name: 'ชูใจ ไม่ผ่าน', roles: ['seller'], status: 'REJECTED', reason: 'รูปบัตรประชาชนไม่ชัด และชื่อบัญชีไม่ตรง', color: '#F4A3A8' },
];

function jpeg(label: string, color: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 500;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('วาดรูปจำลองไม่ได้');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 800, 500);
  ctx.fillStyle = '#1A2E24';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText('Local2Hand เอกสารจำลอง', 40, 180);
  ctx.font = '28px sans-serif';
  ctx.fillText(label, 40, 250);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('สร้างรูปไม่สำเร็จ'))), 'image/jpeg', 0.85);
  });
}

async function uploadDoc(storage: FirebaseStorage, uid: string, fileName: string, label: string, color: string): Promise<string> {
  const blob = await jpeg(`${label} · ${uid}`, color);
  const file = ref(storage, `kyc_docs/${uid}/${fileName}`);
  await uploadBytes(file, blob, { contentType: 'image/jpeg' });
  return getDownloadURL(file);
}

export async function seedMockUsers(database: Firestore, storage: FirebaseStorage): Promise<number> {
  const now = new Date().toISOString();
  for (const seed of SEEDS) {
    const docs: VerificationDocs = emptyVerificationDocs();
    docs.nationalId = await uploadDoc(storage, seed.id, 'national-id.jpg', 'บัตรประชาชน', seed.color);
    docs.driverLicense = await uploadDoc(storage, seed.id, 'driver-license.jpg', 'ใบขับขี่', seed.color);
    docs.bankBook = await uploadDoc(storage, seed.id, 'bank-book.jpg', 'หน้าสมุดบัญชี', seed.color);
    const reviewed = seed.status === 'APPROVED' || seed.status === 'REJECTED' || seed.status === 'SUSPENDED';
    const profile: UserPublicProfile = {
      displayName: seed.name,
      avatarUrl: null,
      roles: seed.roles,
      rating: 5,
      verificationStatus: seed.status,
      verificationReviewedAt: reviewed ? now : null,
      verificationHistory: reviewed
        ? [{ status: seed.status as VerificationStatus, at: now, reason: seed.reason }]
        : [],
      assignedBranchId: null,
      branchId: null,
      createdAt: now,
    };
    await setDoc(doc(database, collectionNames.users, seed.id), profile);
    await setDoc(doc(database, collectionNames.users, seed.id, 'private', 'profile'), {
      fullName: seed.name,
      phone: '0812345678',
      exactAddress: '123 ถนนเพชรเกษม ตำบลหาดใหญ่ อำเภอหาดใหญ่ จังหวัดสงขลา',
      location: { lat: 7.011, lng: 100.476 },
      bankAccount: {
        bankCode: 'KBANK',
        accountNumber: '1234567890',
        accountName: seed.name,
        promptPayId: '0812345678',
      },
      activeDriverIds: [],
      rejectionReason: seed.reason,
      verificationDocs: docs,
      updatedAt: now,
    });
  }
  return SEEDS.length;
}
