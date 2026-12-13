import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { collectionNames } from '@local2hand/shared';
import './admin';
import { canSellerReply, reviewPublicMessage } from './services/questionPolicy';

const callOptions = { region: 'asia-southeast1' as const, invoker: 'public' as const, timeoutSeconds: 30 };

function readId(data: unknown, key: string): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const value = (data as Record<string, unknown>)[key];
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpsError('invalid-argument', `${key} ไม่ถูกต้อง`);
  }
  return value;
}

function readMessage(data: unknown): string {
  if (!data || typeof data !== 'object') throw new HttpsError('invalid-argument', 'ข้อมูลไม่ครบ');
  const text = (data as { text?: unknown }).text;
  if (typeof text !== 'string') throw new HttpsError('invalid-argument', 'กรุณาพิมพ์ข้อความ');
  const decision = reviewPublicMessage(text);
  if (!decision.ok) throw new HttpsError('invalid-argument', decision.message, { reason: decision.reason });
  return decision.text;
}

export const submitProductQuestion = onCall(callOptions, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  const productId = readId(request.data, 'productId');
  const text = readMessage(request.data);
  const productRef = getFirestore().collection(collectionNames.products).doc(productId);
  const product = await productRef.get();
  if (!product.exists || product.get('status') !== 'ACTIVE') {
    throw new HttpsError('failed-precondition', 'สินค้านี้ยังไม่เปิดให้ถาม');
  }
  if (product.get('sellerId') === request.auth.uid) {
    throw new HttpsError('failed-precondition', 'ผู้ขายตอบคำถามได้จากปุ่มตอบ');
  }
  const question = productRef.collection('questions').doc();
  await question.set({
    askerId: request.auth.uid,
    question: text,
    answer: null,
    answeredAt: null,
    createdAt: new Date().toISOString(),
  });
  return { questionId: question.id };
});

export const replyProductQuestion = onCall(callOptions, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ต้องเข้าสู่ระบบ');
  const productId = readId(request.data, 'productId');
  const questionId = readId(request.data, 'questionId');
  const text = readMessage(request.data);
  const db = getFirestore();
  const productRef = db.collection(collectionNames.products).doc(productId);
  const product = await productRef.get();
  if (!product.exists) throw new HttpsError('not-found', 'ไม่พบสินค้า');
  if (!canSellerReply(product.get('sellerId'), request.auth.uid)) {
    throw new HttpsError('permission-denied', 'เฉพาะผู้ขายเจ้าของสินค้า');
  }
  const questionRef = productRef.collection('questions').doc(questionId);
  const question = await questionRef.get();
  if (!question.exists) throw new HttpsError('not-found', 'ไม่พบคำถาม');
  await questionRef.update({
    answer: text,
    answeredAt: new Date().toISOString(),
  });
  return { ok: true };
});
