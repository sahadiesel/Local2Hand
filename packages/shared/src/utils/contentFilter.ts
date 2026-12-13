const PHONE_CANDIDATE = /[+0-9][+0-9\s\u2010-\u2014\-()]{7,20}[0-9]/g;
const SEPARATORS = /[\s\u2010-\u2014\-()]/g;

const OFF_PLATFORM_PATTERNS = [
  /\bline\b/i,
  /ไลน์/,
  /(?<![A-Za-z0-9._%+-])@[A-Za-z0-9][A-Za-z0-9._-]{1,30}/,
  /โทร(?!ทัศน์)/,
];

export type ContentBlockReason = 'thai_phone' | 'off_platform';

export interface ContentInspection {
  allowed: boolean;
  reasons: ContentBlockReason[];
  phones: string[];
}

function normalizeThaiPhone(raw: string): string | null {
  const compact = raw.replace(SEPARATORS, '');
  if (!/^\+?\d+$/.test(compact)) return null;
  let digits = compact.startsWith('+') ? compact.slice(1) : compact;
  if (digits.startsWith('66')) digits = `0${digits.slice(2)}`;
  if (!digits.startsWith('0')) return null;
  if (digits.length !== 9 && digits.length !== 10) return null;
  return digits;
}

/** Thai numbers of 9–10 digits, including spaces, hyphens, and a +66 prefix. */
export function findThaiPhoneNumbers(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PHONE_CANDIDATE)) {
    const normalized = normalizeThaiPhone(match[0]);
    if (normalized) found.add(normalized);
  }
  return [...found];
}

/**
 * Off-platform solicitation: line / ไลน์ / a LINE @id / โทร.
 * `โทรทัศน์` stays allowed so appliance descriptions are not blocked by the TV word.
 */
export function hasOffPlatformSolicitation(text: string): boolean {
  return OFF_PLATFORM_PATTERNS.some((pattern) => pattern.test(text));
}

export function inspectText(text: string): ContentInspection {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  const phones = findThaiPhoneNumbers(text);
  const reasons: ContentBlockReason[] = [];
  if (phones.length > 0) reasons.push('thai_phone');
  if (hasOffPlatformSolicitation(text)) reasons.push('off_platform');
  return {
    allowed: reasons.length === 0,
    reasons,
    phones,
  };
}

export type DisplayNameIssue = 'empty' | 'short' | 'thai_phone' | 'off_platform';

/** A public name is required, at least 2 characters, and cannot carry a phone or LINE id. */
export function inspectDisplayName(name: string): DisplayNameIssue | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length < 2) return 'short';
  const inspection = inspectText(trimmed);
  if (inspection.reasons.includes('thai_phone')) return 'thai_phone';
  if (inspection.reasons.includes('off_platform')) return 'off_platform';
  return null;
}

export function displayNameIssueText(issue: DisplayNameIssue): string {
  if (issue === 'empty' || issue === 'short') return 'กรอกชื่อที่แสดงผลอย่างน้อย 2 ตัวอักษร';
  if (issue === 'thai_phone') return 'ห้ามใส่เบอร์โทรในชื่อที่แสดงผล';
  return 'ห้ามใส่ไอดีไลน์หรือช่องทางติดต่อในชื่อที่แสดงผล';
}
