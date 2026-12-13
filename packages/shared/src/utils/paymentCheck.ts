import { toSatang } from './pricing';

export type SlipRejection =
  | 'ORDER_NOT_PAYABLE'
  | 'ORDER_TOTALS_INVALID'
  | 'ORDER_TIME_INVALID'
  | 'RECEIVER_MISMATCH'
  | 'AMOUNT_MISMATCH'
  | 'SLIP_REUSED'
  | 'SLIP_TIME_INVALID'
  | 'SLIP_TOO_OLD';

export const SLIP_REJECTION_MESSAGE: Record<SlipRejection, string> = {
  ORDER_NOT_PAYABLE: 'ออเดอร์ไม่ได้อยู่ในสถานะรอชำระเงิน',
  ORDER_TOTALS_INVALID: 'ยอดในออเดอร์ไม่สมดุล',
  ORDER_TIME_INVALID: 'เวลาที่สร้างออเดอร์ไม่ถูกต้อง',
  RECEIVER_MISMATCH: 'ผู้รับเงินในสลิปไม่ตรงกับร้าน K SHOP',
  AMOUNT_MISMATCH: 'ยอดเงินในสลิปไม่ตรงกับยอดที่ต้องชำระ',
  SLIP_REUSED: 'สลิปนี้ถูกใช้แล้ว',
  SLIP_TIME_INVALID: 'อ่านเวลาบนสลิปไม่ได้',
  SLIP_TOO_OLD: 'เวลาบนสลิปต้องเกิดหลังเวลาที่สร้างออเดอร์',
};

export interface SlipFacts {
  transRef: string;
  amountThb: number;
  receiverRef: string | null;
  receiverName: string | null;
  /** Bank account on the slip. May be masked with x. */
  receiverAccount?: string | null;
  /** PromptPay or biller proxy on the slip. May be masked with x. */
  receiverProxy?: string | null;
  ref1?: string | null;
  toMerchantId?: string | null;
  /** Serialized receiver object only — sender fields must not be included. */
  receiverBlob: string;
  slipTimeMs: number | null;
}

export interface OrderPaymentFacts {
  status: string;
  itemPrice: number;
  commission: number;
  deliveryFee: number;
  totalBuyerPay: number;
  sellerNet: number;
  createdAtMs: number | null;
}

export type SlipDecision = { ok: true } | { ok: false; reason: SlipRejection };

function fold(value: string): string {
  return value.replace(/\s+/g, '').toLocaleUpperCase();
}

/** Keep digits and mask letters so `XXX-X-XX123-4` lines up with `9999991234`. */
export function normalizeAccountToken(value: string): string {
  return value.toUpperCase().replace(/[^0-9X]/g, '');
}

/**
 * Visible digits must sit in the same positions.
 * A fully masked value, or an empty value, does not match.
 */
export function maskedAccountMatches(expected: string, observed: string | null | undefined): boolean {
  if (!observed) return false;
  const exp = normalizeAccountToken(expected);
  const obs = normalizeAccountToken(observed);
  if (!exp || !obs || !/[0-9]/.test(obs) || exp.length !== obs.length) return false;
  for (let index = 0; index < obs.length; index += 1) {
    const digit = obs[index];
    if (digit === 'X') continue;
    if (digit !== exp[index]) return false;
  }
  return true;
}

/** A bank may cut the name. `นาย สวัสดี ค` still agrees with `นาย สวัสดี ครับ`. */
export function partialNameMatches(expected: string, observed: string | null | undefined): boolean {
  const exp = expected.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  const obs = (observed ?? '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  if (!exp || !obs) return false;
  if (exp.includes(obs) || obs.includes(exp)) return true;
  const expWords = exp.split(' ');
  const obsWords = obs.split(' ');
  if (obsWords.length > expWords.length) return false;
  return obsWords.every((word, index) => {
    const target = expWords[index] ?? '';
    return target.startsWith(word) || word.startsWith(target);
  });
}

function textHit(haystack: string, needle: string): boolean {
  const folded = fold(needle);
  return folded.length > 0 && haystack.includes(folded);
}

function nameAgrees(slip: SlipFacts, accountName: string): boolean {
  if (partialNameMatches(accountName, slip.receiverName) || textHit(fold(slip.receiverBlob), accountName)) return true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(slip.receiverBlob) as unknown;
  } catch {
    return false;
  }
  const record = parsed !== null && typeof parsed === 'object' ? parsed as { displayName?: unknown; name?: unknown } : {};
  const displayName = typeof record.displayName === 'string' ? record.displayName : null;
  const name = typeof record.name === 'string' ? record.name : null;
  return partialNameMatches(accountName, displayName) || partialNameMatches(accountName, name);
}

function receiverMatches(slip: SlipFacts, merchantRef: string, accountName: string): boolean {
  const pieces = [
    slip.receiverRef,
    slip.receiverName,
    slip.receiverAccount,
    slip.receiverProxy,
    slip.ref1,
    slip.toMerchantId,
    slip.receiverBlob,
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const blob = fold(pieces.join('\n'));
  if (textHit(blob, merchantRef) || nameAgrees(slip, accountName)) return true;
  const accounts = [slip.receiverRef, slip.receiverAccount, slip.receiverProxy, slip.ref1, slip.toMerchantId];
  return accounts.some((value) => maskedAccountMatches(merchantRef, value));
}

function totalsBalance(order: OrderPaymentFacts): boolean {
  const item = toSatang(order.itemPrice);
  const commission = toSatang(order.commission);
  const delivery = toSatang(order.deliveryFee);
  const buyer = toSatang(order.totalBuyerPay);
  const seller = toSatang(order.sellerNet);
  if (seller < 0 || commission < 0 || delivery < 0 || item < 0) return false;
  return buyer === item + delivery && seller === item - commission && seller + commission + delivery === buyer;
}

/**
 * The four slip gates, in order: receiver, amount, reuse, then slip time after the order.
 * The order must still be `RESERVED`. Expiry is enforced by the caller before this runs.
 * A balanced escrow split is checked first so a bad order is not marked paid.
 */
export function evaluateSlipPayment(input: {
  order: OrderPaymentFacts;
  slip: SlipFacts;
  slipAlreadyUsed: boolean;
  merchantRef: string;
  accountName: string;
}): SlipDecision {
  const { order, slip } = input;
  if (order.status !== 'RESERVED') return { ok: false, reason: 'ORDER_NOT_PAYABLE' };
  if (!totalsBalance(order)) return { ok: false, reason: 'ORDER_TOTALS_INVALID' };
  if (order.createdAtMs === null) return { ok: false, reason: 'ORDER_TIME_INVALID' };
  if (slip.slipTimeMs === null) return { ok: false, reason: 'SLIP_TIME_INVALID' };
  if (!receiverMatches(slip, input.merchantRef, input.accountName)) {
    return { ok: false, reason: 'RECEIVER_MISMATCH' };
  }
  if (toSatang(slip.amountThb) !== toSatang(order.totalBuyerPay)) {
    return { ok: false, reason: 'AMOUNT_MISMATCH' };
  }
  if (input.slipAlreadyUsed) return { ok: false, reason: 'SLIP_REUSED' };
  if (slip.slipTimeMs <= order.createdAtMs) return { ok: false, reason: 'SLIP_TOO_OLD' };
  return { ok: true };
}
