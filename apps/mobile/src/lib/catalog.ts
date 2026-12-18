import type { ItemCondition, ItemSize } from '@local2hand/shared';

export const PRODUCT_CATEGORIES = [
  'อะไหล่และอุปกรณ์รถ',
  'เครื่องมือช่าง',
  'ของใช้ในบ้าน',
  'อุปกรณ์ทำสวน/เกษตร',
  'เครื่องใช้ไฟฟ้า',
  'สินค้าเบ็ดเตล็ด',
] as const;

export const CONDITION_LABEL: Record<ItemCondition, string> = {
  NEW: 'มือหนึ่ง',
  USED: 'มือสอง',
};

export const SIZE_LABEL: Record<ItemSize, string> = {
  S: 'S เล็ก',
  M: 'M กลาง',
  L: 'L ใหญ่',
};

export function baht(value: number): string {
  const text = new Intl.NumberFormat('th-TH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
  return `${text} บาท`;
}

export function formatDistanceKm(km: number): string {
  if (km < 1) return 'ห่างไม่ถึง 1 กม.';
  return `ห่างประมาณ ${Math.round(km)} กม.`;
}

export function toE164Thai(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('66') && (digits.length === 11 || digits.length === 10)) return `+${digits}`;
  if (digits.startsWith('0') && (digits.length === 9 || digits.length === 10)) return `+66${digits.slice(1)}`;
  return null;
}
