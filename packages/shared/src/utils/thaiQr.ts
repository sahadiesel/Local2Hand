const CRC_POLYNOMIAL = 0x1021;

interface TlvField {
  tag: string;
  value: string;
}

/**
 * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, xorout 0x0000).
 * This is the checksum EMVCo / Thai QR Payment puts in tag 63.
 */
export function crc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (let index = 0; index < payload.length; index += 1) {
    crc ^= payload.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ CRC_POLYNOMIAL) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function parseEmvTlv(payload: string): TlvField[] {
  const fields: TlvField[] = [];
  let offset = 0;
  while (offset < payload.length) {
    if (offset + 4 > payload.length) throw new Error('Truncated EMV TLV');
    const tag = payload.slice(offset, offset + 2);
    const lengthText = payload.slice(offset + 2, offset + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lengthText)) {
      throw new Error('Invalid EMV TLV header');
    }
    const length = Number(lengthText);
    const valueStart = offset + 4;
    const value = payload.slice(valueStart, valueStart + length);
    if (value.length !== length) throw new Error('Truncated EMV TLV value');
    fields.push({ tag, value });
    offset = valueStart + length;
  }
  return fields;
}

function formatTlv(tag: string, value: string): string {
  if (value.length > 99) throw new Error(`TLV value for tag ${tag} is too long`);
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

/** Tag 54 amount, two decimal places, max 13 characters (EMVCo). */
export function formatQrAmount(amountThb: number): string {
  if (!Number.isFinite(amountThb) || amountThb < 0) {
    throw new Error('Amount must be a non-negative finite number');
  }
  const text = amountThb.toFixed(2);
  if (text.length > 13) throw new Error('Amount exceeds EMV tag 54 length');
  return text;
}

/**
 * Insert or replace tag 54 (transaction amount) and recompute tag 63.
 * The CRC covers the payload including the `6304` header and excludes the CRC itself.
 */
export function embedQrAmount(payload: string, amountThb: number): string {
  const amount = formatQrAmount(amountThb);
  const fields = parseEmvTlv(payload).filter((field) => field.tag !== '54' && field.tag !== '63');
  const amountField = { tag: '54', value: amount };
  const currencyIndex = fields.findIndex((field) => field.tag === '53');
  if (currencyIndex >= 0) {
    fields.splice(currencyIndex + 1, 0, amountField);
  } else {
    const countryIndex = fields.findIndex((field) => field.tag === '58');
    if (countryIndex >= 0) fields.splice(countryIndex, 0, amountField);
    else fields.push(amountField);
  }
  const body = fields.map((field) => formatTlv(field.tag, field.value)).join('');
  const withCrcHeader = `${body}6304`;
  return `${withCrcHeader}${crc16CcittFalse(withCrcHeader)}`;
}

export function readQrAmount(payload: string): string | null {
  const amount = parseEmvTlv(payload).find((field) => field.tag === '54');
  return amount?.value ?? null;
}

function promptPayAccount(promptPayId: string): { tag: '01' | '02'; value: string } {
  const digits = promptPayId.replace(/\D/g, '');
  if (digits.length === 13) return { tag: '02', value: digits };
  let phone = digits;
  if (phone.startsWith('0')) phone = `66${phone.slice(1)}`;
  if (!phone.startsWith('66') || phone.length < 11 || phone.length > 13) {
    throw new Error('PromptPay id must be a Thai mobile number or a 13-digit national id');
  }
  return { tag: '01', value: `00${phone}` };
}

/**
 * Dynamic PromptPay payload for a seller payout.
 * Tag 54 is written by `embedQrAmount`, so the scanned amount is the net.
 */
export function buildPromptPayQr(promptPayId: string, amountThb: number): string {
  const account = promptPayAccount(promptPayId);
  const merchant = formatTlv('00', 'A000000677010111') + formatTlv(account.tag, account.value);
  const body = [
    formatTlv('00', '01'),
    formatTlv('01', '12'),
    formatTlv('29', merchant),
    formatTlv('53', '764'),
    formatTlv('58', 'TH'),
    formatTlv('59', 'LOCAL2HAND'),
    formatTlv('60', 'HATYAI'),
  ].join('');
  return embedQrAmount(body, amountThb);
}

export function qrCrcIsValid(payload: string): boolean {
  if (payload.length < 8 || !payload.slice(0, -4).endsWith('6304')) return false;
  const body = payload.slice(0, -4);
  return crc16CcittFalse(body) === payload.slice(-4).toUpperCase();
}
