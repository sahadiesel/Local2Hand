import { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  BUSINESS_RULES_DOC_ID,
  businessRules as fallbackRules,
  collectionNames,
  commissionUsesMinimum,
  parseBusinessRules,
  readOrderClaim,
  settleDiscountClaim,
  settleReturnClaim,
  type BusinessRules,
  type ItemSize,
  type OrderClaim,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { db, functions } from '../firebase';
import { BranchMark, useHqBranch, useOperationalBranch } from '../hqBranch';
import { baht } from '../lib/labels';

type Outcome = 'RESOLVED_REJECTED' | 'RESOLVED_DISCOUNT' | 'RESOLVED_RETURN';

interface ClaimOrder {
  id: string;
  productId: string;
  productTitle: string;
  productPhotoUrl: string | null;
  productPhotoUrls: string[];
  itemPrice: number;
  deliveryFee: number;
  distanceKm: number;
  size: ItemSize;
  status: string;
  branchId: string | null;
  deliveryTripId: string | null;
  claim: OrderClaim;
}

function httpsText(url: unknown): string | null {
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

function readClaimOrder(id: string, data: Record<string, unknown>): ClaimOrder | null {
  if (typeof data.itemPrice !== 'number') return null;
  const photos = Array.isArray(data.productPhotoUrls)
    ? data.productPhotoUrls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
    : [];
  return {
    id,
    productId: typeof data.productId === 'string' ? data.productId : '',
    productTitle: typeof data.productTitle === 'string' ? data.productTitle : 'สินค้า',
    productPhotoUrl: httpsText(data.productPhotoUrl),
    productPhotoUrls: photos,
    itemPrice: data.itemPrice,
    deliveryFee: typeof data.deliveryFee === 'number' ? data.deliveryFee : 0,
    distanceKm: typeof data.routeDistanceKm === 'number' ? data.routeDistanceKm : 0,
    size: data.size === 'M' || data.size === 'L' ? data.size : 'S',
    status: typeof data.status === 'string' ? data.status : '',
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    deliveryTripId: typeof data.deliveryTripId === 'string' ? data.deliveryTripId : null,
    claim: readOrderClaim(data.claim),
  };
}

function callableMessage(cause: unknown): string {
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  return 'ทำรายการไม่สำเร็จ';
}

export function ClaimsPage() {
  const { pricing, branchScope } = useAdminAuth();
  const operational = useOperationalBranch();
  const { branchName } = useHqBranch();
  const canResolve = pricing || Boolean(branchScope);
  const [rules, setRules] = useState<BusinessRules>(fallbackRules);
  const [disputed, setDisputed] = useState<ClaimOrder[]>([]);
  const [returnFees, setReturnFees] = useState<ClaimOrder[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [pickup, setPickup] = useState<string[]>([]);
  const [dropoff, setDropoff] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<Outcome>('RESOLVED_REJECTED');
  const [discount, setDiscount] = useState('');
  const [refundDelivery, setRefundDelivery] = useState(false);
  const [adminNote, setAdminNote] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!db) return undefined;
    return onSnapshot(doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), (snap) => {
      setRules(snap.exists() ? parseBusinessRules(snap.data()) : fallbackRules);
    });
  }, []);

  useEffect(() => {
    if (!db || operational === '') return undefined;
    if (operational) {
      const scoped = query(collection(db, collectionNames.orders), where('branchId', '==', operational));
      return onSnapshot(scoped, (snap) => {
        const rows = snap.docs.flatMap((item) => {
          const row = readClaimOrder(item.id, item.data());
          return row ? [row] : [];
        });
        setDisputed(rows.filter((row) => row.status === 'DISPUTED'));
        setReturnFees(rows.filter((row) => row.claim.returnFeeStatus === 'PENDING_SELLER_PAYMENT'));
      }, (cause) => setError(callableMessage(cause)));
    }
    const openQuery = query(collection(db, collectionNames.orders), where('status', '==', 'DISPUTED'));
    const feeQuery = query(collection(db, collectionNames.orders), where('claim.returnFeeStatus', '==', 'PENDING_SELLER_PAYMENT'));
    const stopOpen = onSnapshot(openQuery, (snap) => {
      setDisputed(snap.docs.flatMap((item) => {
        const row = readClaimOrder(item.id, item.data());
        return row ? [row] : [];
      }));
    }, (cause) => setError(callableMessage(cause)));
    const stopFees = onSnapshot(feeQuery, (snap) => {
      setReturnFees(snap.docs.flatMap((item) => {
        const row = readClaimOrder(item.id, item.data());
        return row ? [row] : [];
      }));
    }, (cause) => setError(callableMessage(cause)));
    return () => {
      stopOpen();
      stopFees();
    };
  }, [operational]);

  const selected = disputed.find((order) => order.id === selectedId) ?? null;

  useEffect(() => {
    if (!db || !selected) {
      setCatalog([]);
      setPickup([]);
      setDropoff([]);
      return undefined;
    }
    const stops: Array<() => void> = [];
    if (selected.productId) {
      stops.push(onSnapshot(doc(db, collectionNames.products, selected.productId), (snap) => {
        const urls = snap.get('photoUrls');
        setCatalog(Array.isArray(urls) ? urls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://')) : []);
      }));
    }
    if (selected.deliveryTripId) {
      stops.push(onSnapshot(doc(db, collectionNames.deliveryTrips, selected.deliveryTripId), (snap) => {
        const raw = snap.get('stops');
        const rows = Array.isArray(raw) ? raw : [];
        const ofOrder = rows.filter((stop) => stop && typeof stop === 'object' && (stop as { orderId?: unknown }).orderId === selected.id);
        const urlsOf = (kind: string) => ofOrder.flatMap((stop) => {
          if ((stop as { kind?: unknown }).kind !== kind) return [];
          const proofs = (stop as { proofImageUrls?: unknown }).proofImageUrls;
          return Array.isArray(proofs) ? proofs.filter((url): url is string => typeof url === 'string' && url.startsWith('https://')) : [];
        });
        setPickup(urlsOf('PICKUP'));
        setDropoff(urlsOf('DROPOFF'));
      }));
    }
    return () => stops.forEach((stop) => stop());
  }, [selected]);

  const discountAmount = Number(discount);
  const discountPreview = useMemo(() => {
    if (!selected || outcome !== 'RESOLVED_DISCOUNT' || !Number.isFinite(discountAmount)) return null;
    try {
      return settleDiscountClaim({ itemPrice: selected.itemPrice, agreedDiscountAmount: discountAmount, rules });
    } catch {
      return null;
    }
  }, [discountAmount, outcome, rules, selected]);

  const returnPreview = useMemo(() => {
    if (!selected || outcome !== 'RESOLVED_RETURN') return null;
    return settleReturnClaim({
      itemPrice: selected.itemPrice,
      originalDeliveryFee: selected.deliveryFee,
      routeDistanceKm: selected.distanceKm,
      size: selected.size,
      refundOriginalDelivery: refundDelivery,
      rules,
    });
  }, [outcome, refundDelivery, rules, selected]);

  async function resolve() {
    if (!functions || !selected || !canResolve) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'resolveOrderClaim');
      await call({
        orderId: selected.id,
        outcome,
        adminNote: adminNote.trim(),
        agreedDiscountAmount: outcome === 'RESOLVED_DISCOUNT' ? discountAmount : undefined,
        refundOriginalDelivery: outcome === 'RESOLVED_RETURN' ? refundDelivery : false,
      });
      setMessage('บันทึกผลการตัดสินแล้ว');
      setAdminNote('');
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function settleFee(orderId: string, method: 'PAID' | 'DEDUCTED') {
    if (!functions || !pricing) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const call = httpsCallable(functions, 'markReturnFeeSettled');
      await call({ orderId, method });
      setMessage(method === 'PAID' ? 'บันทึกว่ารับค่าส่งคืนแล้ว' : 'บันทึกว่าหักค่าส่งคืนจากยอดผู้ขายแล้ว');
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const originals = selected
    ? [...catalog, ...selected.productPhotoUrls, ...(selected.productPhotoUrl ? [selected.productPhotoUrl] : [])]
      .filter((url, index, all) => all.indexOf(url) === index)
    : [];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">จัดการเคลมสินค้า (Claims & Disputes)</h1>
        <p className="mt-1 text-sm text-stone-600">เคสที่เปิดเคลมอยู่ เงินผู้ขายถูกระงับจนกว่าจะตัดสิน</p>
      </div>
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}
      {operational === '' ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">บัญชียังไม่ได้ผูกสาขา</p> : null}
      {!canResolve ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">พนักงานดูเคสได้ การตัดสินทำได้เฉพาะแอดมิน</p> : null}
      {operational ? <p className="text-sm text-stone-600">ประวัติเคลมในสาขา {branchName(operational)}</p> : null}

      <div className="grid gap-3">
        {disputed.length === 0 ? <p className="text-sm text-stone-600">ไม่มีเคสที่กำลังเคลม</p> : null}
        {disputed.map((order) => (
          <button
            key={order.id}
            type="button"
            onClick={() => setSelectedId(order.id)}
            className={`rounded-2xl bg-white p-4 text-left shadow-sm ${selectedId === order.id ? 'ring-2 ring-pine' : ''}`}
          >
            <span className="font-bold">{order.productTitle}</span>
            <span className="ml-2"><BranchMark branchId={order.branchId} /></span>
            <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">เงินผู้ขายถูกระงับอยู่</span>
            <span className="mt-1 block text-sm text-stone-600">{order.claim.reason ?? 'ไม่มีเหตุผล'} · ราคา {baht(order.itemPrice)}</span>
          </button>
        ))}
      </div>

      {selected ? (
        <div className="space-y-4 rounded-2xl bg-white p-4 shadow-sm">
          <h2 className="font-bold">เทียบรูป {selected.productTitle}</h2>
          <PhotoStrip title="รูปสินค้าต้นฉบับ" urls={originals} />
          <PhotoStrip title="รูปตอนรับของ" urls={pickup} />
          <PhotoStrip title="รูปตอนส่งมอบ" urls={dropoff} />
          <PhotoStrip title="รูปหลักฐานเคลมของผู้ซื้อ" urls={selected.claim.evidenceImageUrls} />

          <div className="grid gap-3 sm:grid-cols-3">
            <OutcomeButton current={outcome} value="RESOLVED_REJECTED" label="ยกคำร้อง" onPick={setOutcome} />
            <OutcomeButton current={outcome} value="RESOLVED_DISCOUNT" label="ตกลงลดราคา" onPick={setOutcome} />
            <OutcomeButton current={outcome} value="RESOLVED_RETURN" label="คืนสินค้าและคืนเงิน" onPick={setOutcome} />
          </div>

          {outcome === 'RESOLVED_DISCOUNT' ? (
            <label className="block text-sm font-semibold">
              ส่วนลดที่ตกลง (บาท)
              <input className="mt-1 w-full rounded-xl border px-3 py-2" value={discount} onChange={(event) => setDiscount(event.target.value)} />
            </label>
          ) : null}
          {outcome === 'RESOLVED_RETURN' ? (
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={refundDelivery} onChange={(event) => setRefundDelivery(event.target.checked)} />
              คืนค่าส่งรอบแรกให้ผู้ซื้อด้วย
            </label>
          ) : null}
          <label className="block text-sm font-semibold">
            บันทึกแอดมิน
            <textarea className="mt-1 w-full rounded-xl border px-3 py-2" rows={3} value={adminNote} onChange={(event) => setAdminNote(event.target.value)} />
          </label>

          <Preview
            outcome={outcome}
            rules={rules}
            discountPreview={discountPreview}
            returnPreview={returnPreview}
            originalDelivery={selected.deliveryFee}
          />

          <button type="button" disabled={!canResolve || busy} onClick={() => void resolve()} className="rounded-xl bg-pine px-5 py-3 font-bold text-white disabled:opacity-50">
            {busy ? 'กำลังบันทึก…' : 'บันทึกการตัดสิน'}
          </button>
        </div>
      ) : null}

      <div className="space-y-3">
        <h2 className="text-lg font-bold">ค่าส่งคืนที่รอรับจากผู้ขาย</h2>
        {returnFees.length === 0 ? <p className="text-sm text-stone-600">ไม่มีรายการค้าง</p> : null}
        {returnFees.map((order) => (
          <div key={order.id} className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="font-bold">{order.productTitle}</p>
            <p className="mt-1"><BranchMark branchId={order.branchId} /></p>
            <p className="text-sm text-stone-600">ค่าส่งกลับ {baht(order.claim.returnDeliveryFee ?? 0)}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!pricing || busy} onClick={() => void settleFee(order.id, 'PAID')} className="rounded-xl bg-pine px-4 py-2 text-sm font-bold text-white disabled:opacity-50">รับเงินแล้ว</button>
              <button type="button" disabled={!pricing || busy} onClick={() => void settleFee(order.id, 'DEDUCTED')} className="rounded-xl border px-4 py-2 text-sm font-bold disabled:opacity-50">หักจากยอดผู้ขาย</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function PhotoStrip({ title, urls }: { title: string; urls: string[] }) {
  return (
    <div>
      <p className="text-sm font-bold">{title}</p>
      {urls.length === 0 ? <p className="text-sm text-stone-500">ไม่มีรูป</p> : (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {urls.map((url) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              <img src={url} alt="" className="h-28 w-28 rounded-xl object-cover" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function OutcomeButton({
  current,
  value,
  label,
  onPick,
}: {
  current: Outcome;
  value: Outcome;
  label: string;
  onPick: (value: Outcome) => void;
}) {
  const on = current === value;
  return (
    <button type="button" onClick={() => onPick(value)} className={`rounded-xl px-3 py-3 text-sm font-bold ${on ? 'bg-pine text-white' : 'bg-stone-100'}`}>
      {label}
    </button>
  );
}

function Preview({
  outcome,
  rules,
  discountPreview,
  returnPreview,
  originalDelivery,
}: {
  outcome: Outcome;
  rules: BusinessRules;
  discountPreview: ReturnType<typeof settleDiscountClaim> | null;
  returnPreview: ReturnType<typeof settleReturnClaim> | null;
  originalDelivery: number;
}) {
  if (outcome === 'RESOLVED_REJECTED') {
    return <p className="rounded-xl bg-stone-50 p-3 text-sm">ยกคำร้องแล้ว ออเดอร์กลับเป็นส่งแล้ว และเริ่มนับวันรับเงินของผู้ขายทันที</p>;
  }
  if (outcome === 'RESOLVED_DISCOUNT') {
    if (!discountPreview) return <p className="rounded-xl bg-amber-50 p-3 text-sm">ใส่ส่วนลดที่มากกว่า 0 และไม่เกินราคาสินค้า</p>;
    const minimum = commissionUsesMinimum(discountPreview.adjustedItemPrice, rules);
    return (
      <div className="rounded-xl bg-emerald-50 p-3 text-sm">
        <p>ราคาหลังส่วนลด {baht(discountPreview.adjustedItemPrice)}</p>
        <p>
          ค่าคอมใหม่ {baht(discountPreview.adjustedCommissionFee)}
          {minimum ? ` (ขั้นต่ำ ${baht(rules.minCommissionThb)})` : ` (${Math.round(rules.commissionRate * 100)}%)`}
        </p>
        <p className="font-bold">ผู้ขายรับสุทธิ {baht(discountPreview.adjustedSellerNetPayout)}</p>
        <p>คืนผู้ซื้อ {baht(discountPreview.buyerRefundAmount)} · ค่าส่งรอบแรก {baht(originalDelivery)} ยังอยู่กับบริษัท</p>
      </div>
    );
  }
  if (!returnPreview) return null;
  return (
    <div className="rounded-xl bg-emerald-50 p-3 text-sm">
      <p>ค่าส่งขากลับที่ผู้ขายต้องจ่าย {baht(returnPreview.returnDeliveryFee)} (ระยะทางและขนาดเดิม)</p>
      <p className="font-bold">คืนผู้ซื้อ {baht(returnPreview.buyerRefundAmount)}</p>
      <p>ค่าคอมและยอดรอโอนผู้ขายเป็น 0</p>
    </div>
  );
}
