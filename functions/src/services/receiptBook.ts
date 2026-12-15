import { type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  businessRulesPath,
  collectionNames,
  formatReceiptNumber,
  issuerSnapshotFrom,
  parseBusinessRules,
  receiptDocId,
  receiptSequencesPath,
  bangkokYearMonth,
  type ReceiptDraft,
  type ReceiptIssuerSnapshot,
} from '@local2hand/shared';

export interface ReceiptBook {
  issuer: ReceiptIssuerSnapshot;
  issue(draft: ReceiptDraft, batchId: string | null, nowIso: string): void;
  saveSequence(nowIso: string): void;
}

/** Read the letterhead and the monthly counter before any write in the transaction. */
export async function openReceiptBook(
  tx: Transaction,
  db: Firestore,
  nowMs: number,
  receiptIds: readonly string[],
): Promise<ReceiptBook> {
  const rulesSnap = await tx.get(db.doc(businessRulesPath()));
  const seqRef = db.doc(receiptSequencesPath());
  const seqSnap = await tx.get(seqRef);
  const existing = new Set<string>();
  for (const id of receiptIds) {
    const snap = await tx.get(db.collection(collectionNames.receipts).doc(id));
    if (snap.exists) existing.add(id);
  }
  const issuer = issuerSnapshotFrom(parseBusinessRules(rulesSnap.data()));
  const month = bangkokYearMonth(nowMs);
  const current = seqSnap.get(month);
  let next = typeof current === 'number' && Number.isInteger(current) && current >= 0 ? current : 0;
  let used = false;
  return {
    issuer,
    issue(draft, batchId, nowIso) {
      const id = receiptDocId(draft.orderId, draft.kind);
      if (existing.has(id)) return;
      existing.add(id);
      next += 1;
      let number: string;
      try {
        number = formatReceiptNumber(month, next);
      } catch {
        throw new HttpsError('resource-exhausted', 'เลขที่ใบเสร็จของเดือนนี้เต็มแล้ว');
      }
      used = true;
      tx.set(db.collection(collectionNames.receipts).doc(id), {
        number,
        kind: draft.kind,
        orderId: draft.orderId,
        branchId: draft.branchId,
        targetUid: draft.targetUid,
        lines: draft.lines,
        total: draft.total,
        issuerSnapshot: { ...draft.issuerSnapshot },
        batchId,
        createdAt: nowIso,
      });
    },
    saveSequence(nowIso) {
      if (!used) return;
      tx.set(seqRef, { [month]: next, updatedAt: nowIso }, { merge: true });
    },
  };
}
