import { businessRules } from '@local2hand/shared';

const EASYSLIP_URL = 'https://developer.easyslip.com/api/v1/verify';
const SLIPOK_URL = 'https://api.slipok.com/api/line/apikey';

export interface VerifySlipOptions {
  /** Real order total. SlipOK compares it and returns code 1013 when it differs. */
  expectedAmountThb?: number | null;
}

type SlipOkSource =
  | { kind: 'url'; url: string }
  | { kind: 'data'; qr: string }
  | { kind: 'files'; imageBase64: string };

export type SlipProviderName = 'mock' | 'easyslip' | 'slipok';

export interface SlipVerifierConfig {
  provider: SlipProviderName;
  apiKey: string;
  slipOkBranchId: string;
  merchantRef: string;
  accountName: string;
}

export interface NormalizedSlip {
  transRef: string;
  amountThb: number;
  paidLocalAmount: number | null;
  sendingBank: string | null;
  receivingBank: string | null;
  transDate: string | null;
  transTime: string | null;
  transTimestamp: string | null;
  sender: Record<string, unknown> | null;
  receiver: Record<string, unknown> | null;
  receiverAccount: string | null;
  receiverProxy: string | null;
  receiverDisplayName: string | null;
  ref1: string | null;
  ref2: string | null;
  ref3: string | null;
  toMerchantId: string | null;
  receiverRef: string | null;
  receiverName: string | null;
  receiverBlob: string;
  slipTimeIso: string;
  raw: unknown;
}

export class SlipApiError extends Error {
  readonly raw: unknown;

  constructor(message: string, raw: unknown) {
    super(message);
    this.name = 'SlipApiError';
    this.raw = raw;
  }
}

function isProvider(value: string): value is SlipProviderName {
  return value === 'mock' || value === 'easyslip' || value === 'slipok';
}

export function readSlipConfig(env: NodeJS.ProcessEnv = process.env): SlipVerifierConfig {
  const provider = (env.SLIP_API_PROVIDER ?? 'mock').trim().toLowerCase();
  if (!isProvider(provider)) {
    throw new SlipApiError('SLIP_API_PROVIDER must be mock, easyslip, or slipok', { provider });
  }
  const easySlipKey = (env.SLIP_API_KEY ?? '').trim();
  const slipOkKey = (env.SLIPOK_API_KEY ?? '').trim();
  return {
    provider,
    apiKey: provider === 'slipok' ? (slipOkKey || easySlipKey) : easySlipKey,
    slipOkBranchId: (env.SLIPOK_BRANCH_ID ?? '').trim(),
    merchantRef: (env.KSHOP_MERCHANT_REF ?? businessRules.kshop.merchantRef).trim(),
    accountName: (env.KSHOP_ACCOUNT_NAME ?? businessRules.kshop.storeName).trim(),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function dig(root: Record<string, unknown>, path: string[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    const record = asRecord(current);
    if (!record) return undefined;
    current = record[key];
  }
  return current;
}

function stringAt(root: Record<string, unknown>, path: string[]): string | null {
  const value = dig(root, path);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function pickString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function readFinite(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function pickAmount(record: Record<string, unknown>): number | null {
  const direct = readFinite(record.amount);
  if (direct !== null) return direct;
  const nested = asRecord(record.amount);
  const inner = nested ? readFinite(nested.amount) : null;
  if (inner !== null) return inner;
  return readFinite(record.paidLocalAmount);
}

function slipOkDate(day: string): string {
  return /^\d{8}$/.test(day) ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}` : day;
}

function pickTime(record: Record<string, unknown>): string | null {
  const direct = pickString(record, ['transTimestamp', 'date', 'transactionDate', 'slipTime', 'datetime']);
  if (direct && !Number.isNaN(Date.parse(direct))) return direct;
  const day = pickString(record, ['transDate']);
  if (!day) return direct;
  const time = pickString(record, ['transTime']) ?? '00:00:00';
  return `${slipOkDate(day)}T${time}+07:00`;
}

function pickReceiverName(receiver: Record<string, unknown>): string | null {
  return (
    stringAt(receiver, ['displayName']) ??
    stringAt(receiver, ['name']) ??
    stringAt(receiver, ['account', 'name', 'th']) ??
    stringAt(receiver, ['account', 'name', 'en']) ??
    stringAt(receiver, ['account', 'name'])
  );
}

function pickReceiverRef(receiver: Record<string, unknown>): string | null {
  return (
    stringAt(receiver, ['proxy', 'value']) ??
    stringAt(receiver, ['account', 'value']) ??
    stringAt(receiver, ['account', 'proxy', 'account']) ??
    stringAt(receiver, ['account', 'bank', 'account'])
  );
}

function textField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

const SLIPOK_BANK_NAMES: Record<string, string> = {
  '002': 'กรุงเทพ',
  '004': 'กสิกรไทย',
  '006': 'กรุงไทย',
  '011': 'ทหารไทยธนชาต',
  '014': 'ไทยพาณิชย์',
  '025': 'กรุงศรีอยุธยา',
  '069': 'เกียรตินาคินภัทร',
  '022': 'ซีไอเอ็มบีไทย',
  '067': 'ทิสโก้',
  '024': 'ยูโอบี',
  '071': 'ไทยเครดิต',
  '073': 'แลนด์ แอนด์ เฮ้าส์',
  '070': 'ไอซีบีซี (ไทย)',
  '098': 'SME',
  '034': 'ธ.ก.ส.',
  '035': 'เอ็กซิม',
  '030': 'ออมสิน',
  '033': 'อาคารสงเคราะห์',
};

function slipOkCode(body: unknown): number | null {
  const root = asRecord(body);
  if (!root || !('code' in root)) return null;
  const code = typeof root.code === 'number' ? root.code : Number(root.code);
  return Number.isInteger(code) ? code : null;
}

function slipOkMessageText(body: unknown): string {
  const root = asRecord(body);
  const message = root && typeof root.message === 'string' ? root.message.trim() : '';
  return message;
}

function bankDelayLabel(body: unknown): { bank: string; minutes: string } {
  const root = asRecord(body) ?? {};
  const message = slipOkMessageText(body);
  const named = textField(root, 'bankName');
  const coded = textField(root, 'bankCode');
  const fromMessage = message.match(/ธนาคาร\s*([^\s]+)/)?.[1] ?? '';
  const bank = named || (coded ? SLIPOK_BANK_NAMES[coded] ?? coded : '') || fromMessage;
  const delay = readFinite(root.delay);
  const fromText = message.match(/(\d+)\s*นาที/)?.[1] ?? '';
  const minutes = delay !== null && delay > 0 ? String(delay) : fromText;
  return { bank, minutes };
}

function earlierSlipTime(body: unknown): string | null {
  const message = slipOkMessageText(body);
  const stamped = message.match(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/);
  if (stamped) return stamped[0];
  const root = asRecord(body);
  const direct = root ? textField(root, 'timestamp') : null;
  if (direct) return direct;
  const data = root ? asRecord(root.data) : null;
  return data ? textField(data, 'transTimestamp') ?? textField(data, 'transDate') : null;
}

/** Thai text for SlipOK codes 1000–1014. Any other numeric code keeps SlipOK's own message. */
export function slipOkErrorMessage(body: unknown): string | null {
  const code = slipOkCode(body);
  if (code === null) return null;
  const message = slipOkMessageText(body);
  switch (code) {
    case 1000:
      return 'กรุณาส่งรูปสลิป ลิงก์รูป หรือข้อความ QR Code ในช่อง files, url หรือ data';
    case 1001:
      return 'ไม่พบสาขา SlipOK ตรวจรหัสสาขาอีกครั้ง';
    case 1002:
      return 'รหัสเชื่อมต่อ SlipOK ไม่ถูกต้อง';
    case 1003:
      return 'แพ็กเกจ SlipOK หมดอายุแล้ว';
    case 1004:
      return 'โควต้า SlipOK เกินแล้ว (เกิน 400 บาท) กรุณาต่อแพ็กเกจ';
    case 1005:
      return 'ไฟล์ไม่ใช่รูปที่รองรับ ใช้ jpg, jpeg, png, jfif หรือ webp';
    case 1006:
      return 'รูปสลิปไม่ถูกต้อง ลองถ่ายใหม่ให้ชัด';
    case 1007:
      return 'ไม่พบ QR Code ในรูปสลิป';
    case 1008:
      return 'QR นี้ไม่ใช่ QR สำหรับตรวจการชำระเงิน';
    case 1009:
      return 'ธนาคารขัดข้องชั่วคราว โปรดตรวจสลิปอีกครั้งใน 15 นาที (ไม่เสียโควต้า)';
    case 1010: {
      const { bank, minutes } = bankDelayLabel(body);
      if (bank && minutes) {
        return `เนื่องจากเป็นสลิปจากธนาคาร${bank} กรุณารอการตรวจสอบสลิปหลังการโอนประมาณ ${minutes} นาที`;
      }
      return message || 'สลิปจากธนาคารนี้ยังตรวจไม่ได้ทันที กรุณารอแล้วส่งตรวจอีกครั้ง';
    }
    case 1011:
      return 'QR Code หมดอายุ หรือไม่มีรายการโอนนี้อยู่จริง';
    case 1012: {
      const when = earlierSlipTime(body);
      return when
        ? `สลิปซ้ำ สลิปนี้เคยส่งเข้ามาในระบบเมื่อ ${when}`
        : 'สลิปซ้ำ สลิปนี้เคยส่งเข้ามาในระบบแล้ว';
    }
    case 1013:
      return 'ยอดเงินในสลิปไม่ตรงกับยอดที่ต้องชำระ';
    case 1014:
      return 'บัญชีผู้รับในสลิปไม่ตรงกับบัญชีร้านค้าที่ผูกไว้ ตรวจการตั้งค่าบัญชีหรือ K SHOP ใน SlipOK หรือการเทียบชื่อและ ref1';
    default:
      return message || `SlipOK ตอบรหัส ${code}`;
  }
}

export function normalizeProviderPayload(body: unknown): NormalizedSlip | null {
  const root = asRecord(body);
  if (!root) return null;
  const data = asRecord(root.data) ?? root;
  const transRef = pickString(data, ['transRef', 'trans_ref', 'transactionId', 'ref']);
  const amountThb = pickAmount(data);
  const slipTimeIso = pickTime(data);
  if (!transRef || amountThb === null || !slipTimeIso) return null;
  const receiver = asRecord(data.receiver);
  const sender = asRecord(data.sender);
  const receiverAccount = receiver ? stringAt(receiver, ['account', 'value']) : null;
  const receiverProxy = receiver ? stringAt(receiver, ['proxy', 'value']) : null;
  const receiverDisplayName = receiver ? stringAt(receiver, ['displayName']) : null;
  const ref1 = textField(data, 'ref1');
  const ref2 = textField(data, 'ref2');
  const ref3 = textField(data, 'ref3');
  const toMerchantId = textField(data, 'toMerchantId');
  const receiverView = {
    displayName: receiverDisplayName,
    name: receiver ? stringAt(receiver, ['name']) : null,
    account: receiver?.account ?? null,
    proxy: receiver?.proxy ?? null,
    ref1,
    ref2,
    ref3,
    toMerchantId,
  };
  return {
    transRef,
    amountThb,
    paidLocalAmount: readFinite(data.paidLocalAmount),
    sendingBank: textField(data, 'sendingBank'),
    receivingBank: textField(data, 'receivingBank'),
    transDate: textField(data, 'transDate'),
    transTime: textField(data, 'transTime'),
    transTimestamp: textField(data, 'transTimestamp'),
    sender,
    receiver,
    receiverAccount,
    receiverProxy,
    receiverDisplayName,
    ref1,
    ref2,
    ref3,
    toMerchantId,
    receiverRef: receiver ? pickReceiverRef(receiver) : null,
    receiverName: receiver ? pickReceiverName(receiver) : null,
    receiverBlob: JSON.stringify(receiverView),
    slipTimeIso,
    raw: body,
  };
}

export function stripDataUrl(input: string): string {
  const trimmed = input.trim();
  const marker = 'base64,';
  const index = trimmed.toLowerCase().indexOf(marker);
  return index >= 0 ? trimmed.slice(index + marker.length) : trimmed;
}

function extractMockPayload(image: string): unknown | null {
  const trimmed = image.trim();
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return null;
    }
  }
  const marker = trimmed.indexOf('MOCK:');
  if (marker < 0) return null;
  try {
    return JSON.parse(trimmed.slice(marker + 'MOCK:'.length).trim()) as unknown;
  } catch {
    return null;
  }
}

function mockSample(config: SlipVerifierConfig): unknown {
  return {
    provider: 'mock',
    status: 200,
    data: {
      transRef: 'MOCK1THB',
      date: new Date().toISOString(),
      amount: { amount: 1, currency: 'THB' },
      receiver: {
        displayName: config.accountName,
        account: {
          name: { th: config.accountName },
          proxy: { type: 'BILLERID', account: config.merchantRef },
        },
      },
    },
  };
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : 'unknown';
    throw new SlipApiError('เชื่อมต่อบริการตรวจสลิปไม่สำเร็จ', { cause });
  }
  const text = await response.text();
  let parsed: unknown = text;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { rawText: text };
    }
  } else {
    parsed = null;
  }
  if (!response.ok) {
    throw new SlipApiError(`บริการตรวจสลิปตอบกลับสถานะ ${response.status}`, parsed);
  }
  return parsed;
}

/** A public image URL, a payment QR string, or the uploaded slip image. Exactly one is sent. */
export function classifySlipPayload(image: string): SlipOkSource {
  const trimmed = image.trim();
  if (/^https:\/\//i.test(trimmed)) return { kind: 'url', url: trimmed };
  const payload = stripDataUrl(trimmed);
  if (payload.startsWith('000201')) return { kind: 'data', qr: payload };
  return { kind: 'files', imageBase64: payload };
}

/** JSON body for `url` or `data`. `files` uses multipart and returns null here. */
export function slipOkJsonBody(
  source: SlipOkSource,
  options: VerifySlipOptions,
): Record<string, unknown> | null {
  if (source.kind === 'files') return null;
  const body: Record<string, unknown> = {
    log: true,
    ...(source.kind === 'url' ? { url: source.url } : { data: source.qr }),
  };
  const amount = options.expectedAmountThb;
  if (typeof amount === 'number' && Number.isFinite(amount)) body.amount = amount;
  return body;
}

function slipImageFile(base64: string): { bytes: Uint8Array; name: string } {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 8) throw new SlipApiError('รูปสลิปไม่ถูกต้อง', null);
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const webp = bytes.subarray(0, 4).toString('ascii') === 'RIFF';
  const name = png ? 'slip.png' : webp ? 'slip.webp' : 'slip.jpg';
  return { bytes: Uint8Array.from(bytes), name };
}

async function readResponseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { rawText: text };
  }
}

async function postAndReadSlipOk(url: string, headers: Record<string, string>, body: string | FormData): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : 'unknown';
    throw new SlipApiError('เชื่อมต่อบริการตรวจสลิปไม่สำเร็จ', { cause });
  }
  const parsed = await readResponseJson(response);
  const code = slipOkCode(parsed);
  const slipOkRejected = code !== null && code >= 1000;
  if (!response.ok || slipOkRejected) {
    throw new SlipApiError(
      slipOkErrorMessage(parsed) ?? `บริการตรวจสลิปตอบกลับสถานะ ${response.status}`,
      parsed,
    );
  }
  return parsed;
}

async function postSlipOk(
  image: string,
  config: SlipVerifierConfig,
  options: VerifySlipOptions,
): Promise<unknown> {
  if (!config.apiKey) throw new SlipApiError('ยังไม่ได้ตั้ง SLIPOK_API_KEY', null);
  if (!config.slipOkBranchId) throw new SlipApiError('ยังไม่ได้ตั้ง SLIPOK_BRANCH_ID', null);
  const endpoint = `${SLIPOK_URL}/${encodeURIComponent(config.slipOkBranchId)}`;
  const source = classifySlipPayload(image);
  const headers: Record<string, string> = { 'x-authorization': config.apiKey };
  if (source.kind === 'files') {
    const file = slipImageFile(source.imageBase64);
    const form = new FormData();
    form.append('files', new Blob([file.bytes]), file.name);
    form.append('log', 'true');
    if (typeof options.expectedAmountThb === 'number' && Number.isFinite(options.expectedAmountThb)) {
      form.append('amount', String(options.expectedAmountThb));
    }
    return postAndReadSlipOk(endpoint, headers, form);
  }
  headers['Content-Type'] = 'application/json';
  return postAndReadSlipOk(endpoint, headers, JSON.stringify(slipOkJsonBody(source, options)));
}

async function verifyWithProvider(
  image: string,
  config: SlipVerifierConfig,
  options: VerifySlipOptions,
): Promise<unknown> {
  if (config.provider === 'mock') {
    throw new SlipApiError('mock provider does not call the network', null);
  }
  if (config.provider === 'easyslip') {
    if (!config.apiKey) throw new SlipApiError('ยังไม่ได้ตั้ง SLIP_API_KEY', null);
    return postJson(
      EASYSLIP_URL,
      { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      { image: stripDataUrl(image) },
    );
  }
  return postSlipOk(image, config, options);
}

export async function verifySlipImage(
  image: string,
  config: SlipVerifierConfig,
  options: VerifySlipOptions = {},
): Promise<NormalizedSlip> {
  const raw = config.provider === 'mock'
    ? (extractMockPayload(image) ?? mockSample(config))
    : await verifyWithProvider(image, config, options);
  const normalized = normalizeProviderPayload(raw);
  if (!normalized) {
    const translated = config.provider === 'slipok' ? slipOkErrorMessage(raw) : null;
    throw new SlipApiError(translated ?? 'อ่านผลตรวจสลิปไม่ได้', raw);
  }
  return normalized;
}
