import { useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  BUSINESS_RULES_DOC_ID,
  LOGIN_BANNER_STORAGE_PATH,
  businessRules as fallbackRules,
  collectionNames,
  parseBusinessRules,
  embedQrAmount,
  quoteOrder,
  type BusinessRules,
  type ItemSize,
} from '@local2hand/shared';
import { useAdminAuth } from '../auth';
import { BranchDesk } from '../components/BranchDesk';
import { LoginBannerField, type LoginBannerHandle } from '../components/LoginBannerField';
import { db, storage } from '../firebase';
import { baht } from '../lib/labels';

function numberField(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function SettingsPage() {
  const { pricing } = useAdminAuth();
  const [rules, setRules] = useState<BusinessRules>(fallbackRules);
  const [samplePrice, setSamplePrice] = useState('1400');
  const [sampleKm, setSampleKm] = useState('6.2');
  const [sampleSize, setSampleSize] = useState<ItemSize>('M');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const bannerRef = useRef<LoginBannerHandle>(null);

  useEffect(() => {
    if (!db) return undefined;
    return onSnapshot(doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), (snap) => {
      setRules(snap.exists() ? parseBusinessRules(snap.data()) : fallbackRules);
    });
  }, []);

  const quote = useMemo(() => {
    const price = Number(samplePrice);
    const km = Number(sampleKm);
    if (!Number.isFinite(price) || price < 0 || !Number.isFinite(km) || km < 0) return null;
    return quoteOrder(price, km, sampleSize, rules);
  }, [rules, sampleKm, samplePrice, sampleSize]);

  function patch(next: Partial<BusinessRules>) {
    setRules((current) => ({ ...current, ...next }));
  }

  async function save() {
    if (!db || !pricing) return;
    const qrProblem = rawQrError(rules.kshop.rawQrPayload);
    if (qrProblem) {
      setError(qrProblem);
      setMessage('');
      return;
    }
    if (!Number.isInteger(rules.claimWindowHours) || rules.claimWindowHours < 1 || rules.claimWindowHours > 168) {
      setError('ชั่วโมงที่แจ้งเคลมได้ต้องเป็นจำนวนเต็ม 1 ถึง 168');
      setMessage('');
      return;
    }
    const lineUrl = rules.platformContact.lineOaUrl.trim();
    if (lineUrl && (!lineUrl.startsWith('https://') || lineUrl.length > 300)) {
      setError('ลิงก์ LINE OA ต้องขึ้นต้นด้วย https:// และยาวไม่เกิน 300 ตัวอักษร');
      setMessage('');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      let imageUrl = bannerRef.current?.removed() ? '' : rules.loginBanner.imageUrl;
      const jpeg = await bannerRef.current?.framedJpeg();
      if (jpeg) {
        if (!storage) throw new Error('ยังไม่ได้ตั้งค่า Firebase Storage');
        const file = ref(storage, LOGIN_BANNER_STORAGE_PATH);
        try {
          await deleteObject(file);
        } catch (cause) {
          const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: string }).code) : '';
          if (code === 'storage/unauthorized') throw new Error('บัญชีนี้บันทึกรูปแบนเนอร์ไม่ได้');
        }
        await uploadBytes(file, jpeg, { contentType: 'image/jpeg' });
        imageUrl = await getDownloadURL(file);
      }
      const stored = parseBusinessRules({
        ...rules,
        commissionRate: rules.commissionRate,
        loginBanner: { imageUrl },
      });
      if (imageUrl && !stored.loginBanner.imageUrl) throw new Error('ลิงก์แบนเนอร์ไม่ถูกต้อง');
      await setDoc(doc(db, collectionNames.appConfig, BUSINESS_RULES_DOC_ID), stored);
      setRules(stored);
      setMessage('บันทึกค่าตั้งค่าแล้ว แอปมือถือจะใช้ค่านี้ทันที');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">ตั้งค่าระบบ ราคา และพิกัด Hub</h1>
        <p className="mt-1 text-sm text-stone-600">แผนที่ใช้ OpenStreetMap ไม่เรียก Google Maps API ค่านี้ใช้กับแอปมือถือทันที รวมค่าส่งตอนสั่งซื้อและ QR หน้าชำระเงิน</p>
      </div>
      {!pricing ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">พนักงานดูและทดลองคำนวณได้ การบันทึกอัตราทำได้เฉพาะแอดมิน</p> : null}
      {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      {message ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p> : null}

      <LoginBannerField imageUrl={rules.loginBanner.imageUrl} disabled={!pricing || busy} handle={bannerRef} />

      <BranchDesk />

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
        <NumberInput label="ค่าคอม (%)" value={Math.round(rules.commissionRate * 1000) / 10} onChange={(value) => patch({ commissionRate: value / 100 })} />
        <NumberInput label="ค่าคอมขั้นต่ำ (บาท)" value={rules.minCommissionThb} onChange={(value) => patch({ minCommissionThb: value })} />
        <NumberInput label="ค่าส่งต่อ กม. (บาท)" value={rules.deliveryRatePerKm} onChange={(value) => patch({ deliveryRatePerKm: value })} />
        <NumberInput label="ค่าส่งขั้นต่ำ (บาท)" value={rules.minDeliveryFeeThb} onChange={(value) => patch({ minDeliveryFeeThb: value })} />
        <NumberInput label="ค่าบริการขนาด S" value={rules.sizeSurchargeThb.S} onChange={(value) => patch({ sizeSurchargeThb: { ...rules.sizeSurchargeThb, S: value } })} />
        <NumberInput label="ค่าบริการขนาด M" value={rules.sizeSurchargeThb.M} onChange={(value) => patch({ sizeSurchargeThb: { ...rules.sizeSurchargeThb, M: value } })} />
        <NumberInput label="ค่าบริการขนาด L" value={rules.sizeSurchargeThb.L} onChange={(value) => patch({ sizeSurchargeThb: { ...rules.sizeSurchargeThb, L: value } })} />
        <label className="block text-sm font-semibold">
          ชื่อร้าน K SHOP
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.kshop.storeName} onChange={(event) => patch({ kshop: { ...rules.kshop, storeName: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          รหัสร้าน K SHOP
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.kshop.merchantRef} onChange={(event) => patch({ kshop: { ...rules.kshop, merchantRef: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          K SHOP Raw QR Payload (EMVCo String)
          <textarea
            className="mt-1 w-full rounded-xl border px-3 py-2 font-mono text-xs"
            rows={4}
            value={rules.kshop.rawQrPayload}
            onChange={(event) => patch({ kshop: { ...rules.kshop, rawQrPayload: event.target.value } })}
            placeholder="000201010212..."
          />
          <span className="mt-1 block text-xs font-normal text-stone-500">ไม่บังคับ ใช้สำหรับฝังยอดเงินอัตโนมัติลงใน QR หน้า Checkout หากเว้นว่าง ผู้ซื้อจะเห็นคำแนะนำให้โอนตามยอดแทนรูป QR</span>
        </label>
      </div>

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">ระยะเคลมและหัวใบเสร็จ</h2>
        <NumberInput
          label="ชั่วโมงที่แจ้งเคลมได้หลังรับสินค้า"
          value={rules.claimWindowHours}
          onChange={(value) => patch({ claimWindowHours: Math.round(value) })}
        />
        <label className="block text-sm font-semibold">
          ชื่อบนหัวเอกสาร
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.receiptIssuer.name} onChange={(event) => patch({ receiptIssuer: { ...rules.receiptIssuer, name: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          ที่อยู่
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.receiptIssuer.address} onChange={(event) => patch({ receiptIssuer: { ...rules.receiptIssuer, address: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold">
          เบอร์โทรบริษัท
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.receiptIssuer.phone} onChange={(event) => patch({ receiptIssuer: { ...rules.receiptIssuer, phone: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold">
          เลขประจำตัวผู้เสียภาษี
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.receiptIssuer.taxId} onChange={(event) => patch({ receiptIssuer: { ...rules.receiptIssuer, taxId: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          ข้อความท้ายเอกสาร
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.receiptIssuer.footerNote} onChange={(event) => patch({ receiptIssuer: { ...rules.receiptIssuer, footerNote: event.target.value } })} />
        </label>
      </div>

      <div className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">ช่องทางติดต่อแพลตฟอร์ม</h2>
        <p className="text-sm text-stone-600 sm:col-span-2">เบอร์และ LINE นี้เป็นของบริษัท แอปมือถือใช้เปิดปุ่มโทรออกด่วนและเปิด LINE OA ไม่ใช่เบอร์ส่วนตัวของสมาชิก</p>
        <label className="block text-sm font-semibold">
          เบอร์โทร
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.platformContact.phone} onChange={(event) => patch({ platformContact: { ...rules.platformContact, phone: event.target.value } })} />
        </label>
        <label className="block text-sm font-semibold">
          LINE OA ID
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.platformContact.lineOaId} onChange={(event) => patch({ platformContact: { ...rules.platformContact, lineOaId: event.target.value } })} placeholder="@local2hand" />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          ลิงก์ LINE OA
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.platformContact.lineOaUrl} onChange={(event) => patch({ platformContact: { ...rules.platformContact, lineOaUrl: event.target.value } })} placeholder="https://line.me/R/ti/p/@local2hand" />
        </label>
        <label className="block text-sm font-semibold sm:col-span-2">
          เวลาทำการ
          <input className="mt-1 w-full rounded-xl border px-3 py-2" value={rules.platformContact.supportHours} onChange={(event) => patch({ platformContact: { ...rules.platformContact, supportHours: event.target.value } })} placeholder="ทุกวัน 09:00–18:00" />
        </label>
      </div>

      <div className="rounded-2xl bg-emerald-50 p-4">
        <h2 className="font-bold">ทดลองคำนวณราคา</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-semibold">
            ราคาสินค้า
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={samplePrice} onChange={(event) => setSamplePrice(event.target.value)} />
          </label>
          <label className="text-sm font-semibold">
            ระยะทาง (กม.)
            <input className="mt-1 w-full rounded-xl border px-3 py-2" value={sampleKm} onChange={(event) => setSampleKm(event.target.value)} />
          </label>
          <label className="text-sm font-semibold">
            ขนาด
            <select className="mt-1 w-full rounded-xl border px-3 py-2" value={sampleSize} onChange={(event) => setSampleSize(event.target.value as ItemSize)}>
              <option value="S">S</option>
              <option value="M">M</option>
              <option value="L">L</option>
            </select>
          </label>
        </div>
        {quote ? (
          <dl className="mt-4 grid gap-1 text-sm">
            <div>ค่าคอม {baht(quote.commission)}</div>
            <div>ค่าส่ง {baht(quote.deliveryFee)} (ปัดกิโลเมตรขึ้น × อัตรา + ค่าขนาด)</div>
            <div>ผู้ซื้อจ่าย {baht(quote.totalBuyerPay)}</div>
            <div className="text-lg font-bold text-pine">ผู้ขายได้รับ {baht(quote.sellerNet)}</div>
          </dl>
        ) : <p className="mt-3 text-sm">ใส่ตัวเลขที่ไม่ติดลบ</p>}
      </div>

      <button type="button" disabled={!pricing || busy} onClick={() => void save()} className="rounded-xl bg-pine px-5 py-3 font-bold text-white disabled:opacity-50">
        {busy ? 'กำลังบันทึก…' : 'บันทึกค่าตั้งค่า'}
      </button>
    </section>
  );
}

function rawQrError(payload: string): string | null {
  const trimmed = payload.trim();
  if (!trimmed) return null;
  if (trimmed.length > 1000) return 'QR Payload ยาวเกิน 1000 ตัวอักษร';
  try {
    embedQrAmount(trimmed, 1);
    return null;
  } catch {
    return 'QR Payload ไม่ใช่สตริง EMVCo ที่อ่านได้';
  }
}

function NumberInput({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <input
        className="mt-1 w-full rounded-xl border px-3 py-2"
        value={Number.isFinite(value) ? value : 0}
        onChange={(event) => onChange(numberField(event.target.value, value))}
      />
    </label>
  );
}
