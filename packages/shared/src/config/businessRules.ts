import type { ItemSize } from '../types/schema';

/** Hat Yai city center. Replace with the surveyed hub pin when the yard is fixed. */
export const HUB_LAT = 7.0086;
export const HUB_LNG = 100.4747;

export interface BusinessRules {
  hub: {
    lat: number;
    lng: number;
    label: string;
  };
  serviceRadiusKm: number;
  commissionRate: number;
  minCommissionThb: number;
  deliveryRatePerKm: number;
  minDeliveryFeeThb: number;
  sizeSurchargeThb: Record<ItemSize, number>;
  kshop: {
    storeName: string;
    merchantRef: string;
    /** EMVCo payload used to embed the buyer total. Empty means checkout has no QR image. */
    rawQrPayload: string;
  };
  /** Hours after delivery during which the buyer may open a claim. */
  claimWindowHours: number;
  /** Company letterhead stored for a later receipt. The phone is the company's public number. */
  receiptIssuer: {
    name: string;
    address: string;
    phone: string;
    taxId: string;
    footerNote: string;
  };
  /** Public support channel shown in the app. Not a member's private phone. */
  platformContact: {
    phone: string;
    lineOaId: string;
    lineOaUrl: string;
    supportHours: string;
  };
  /** First-screen advertisement. An empty imageUrl hides the banner. */
  loginBanner: {
    imageUrl: string;
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function finiteIn(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return fallback;
  return value;
}

function nonEmpty(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/** Optional payment QR. Blank or longer than 1000 characters is treated as unset. */
function clipped(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function claimHours(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 168) return fallback;
  return value;
}

/** Public https URLs only. Spaces and other schemes are treated as unset. */
function httpsUrlOrEmpty(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > max || /\s/.test(trimmed)) return '';
  return trimmed;
}

/** LINE OA links are public https URLs. Anything else is treated as unset. */
function httpsOrEmpty(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed.startsWith('https://') || trimmed.length > max) return '';
  return trimmed;
}

function readQrPayload(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1000) return '';
  return trimmed;
}

/**
 * Live `app_config/business_rules` merged onto the code defaults.
 * A commission value above 1 and at most 100 is treated as a percent (10 → 0.10).
 */
export function parseBusinessRules(input: unknown): BusinessRules {
  const data = asRecord(input);
  const hub = asRecord(data.hub);
  const size = asRecord(data.sizeSurchargeThb);
  const kshop = asRecord(data.kshop);
  const issuer = asRecord(data.receiptIssuer);
  const contact = asRecord(data.platformContact);
  const banner = asRecord(data.loginBanner);
  let commissionRate = businessRules.commissionRate;
  if (typeof data.commissionRate === 'number' && Number.isFinite(data.commissionRate) && data.commissionRate >= 0) {
    if (data.commissionRate > 1 && data.commissionRate <= 100) commissionRate = data.commissionRate / 100;
    else if (data.commissionRate <= 1) commissionRate = data.commissionRate;
  }
  return {
    hub: {
      lat: finiteIn(hub.lat, businessRules.hub.lat, -90, 90),
      lng: finiteIn(hub.lng, businessRules.hub.lng, -180, 180),
      label: nonEmpty(hub.label, businessRules.hub.label),
    },
    serviceRadiusKm: finiteIn(data.serviceRadiusKm, businessRules.serviceRadiusKm, 0, 500),
    commissionRate,
    minCommissionThb: finiteIn(data.minCommissionThb, businessRules.minCommissionThb, 0, 1_000_000),
    deliveryRatePerKm: finiteIn(data.deliveryRatePerKm, businessRules.deliveryRatePerKm, 0, 10_000),
    minDeliveryFeeThb: finiteIn(data.minDeliveryFeeThb, businessRules.minDeliveryFeeThb, 0, 1_000_000),
    sizeSurchargeThb: {
      S: finiteIn(size.S, businessRules.sizeSurchargeThb.S, 0, 1_000_000),
      M: finiteIn(size.M, businessRules.sizeSurchargeThb.M, 0, 1_000_000),
      L: finiteIn(size.L, businessRules.sizeSurchargeThb.L, 0, 1_000_000),
    },
    kshop: {
      storeName: nonEmpty(kshop.storeName, businessRules.kshop.storeName),
      merchantRef: nonEmpty(kshop.merchantRef, businessRules.kshop.merchantRef),
      rawQrPayload: readQrPayload(kshop.rawQrPayload),
    },
    claimWindowHours: claimHours(data.claimWindowHours, businessRules.claimWindowHours),
    receiptIssuer: {
      name: nonEmpty(clipped(issuer.name, 120), businessRules.receiptIssuer.name),
      address: clipped(issuer.address, 300),
      phone: clipped(issuer.phone, 40),
      taxId: clipped(issuer.taxId, 20),
      footerNote: clipped(issuer.footerNote, 300),
    },
    platformContact: {
      phone: clipped(contact.phone, 40),
      lineOaId: clipped(contact.lineOaId, 64),
      lineOaUrl: httpsOrEmpty(contact.lineOaUrl, 300),
      supportHours: clipped(contact.supportHours, 120),
    },
    loginBanner: {
      imageUrl: httpsUrlOrEmpty(banner.imageUrl, 2000),
    },
  };
}

export const businessRules: BusinessRules = {
  hub: {
    lat: HUB_LAT,
    lng: HUB_LNG,
    label: 'Hat Yai',
  },
  serviceRadiusKm: 30,
  commissionRate: 0.1,
  minCommissionThb: 50,
  deliveryRatePerKm: 1,
  minDeliveryFeeThb: 0,
  sizeSurchargeThb: {
    S: 0,
    M: 0,
    L: 0,
  },
  kshop: {
    storeName: 'Local2Hand',
    merchantRef: 'KPS004EXT01001344642',
    rawQrPayload: '',
  },
  claimWindowHours: 24,
  receiptIssuer: {
    name: 'Local2Hand',
    address: '',
    phone: '',
    taxId: '',
    footerNote: '',
  },
  platformContact: {
    phone: '',
    lineOaId: '',
    lineOaUrl: '',
    supportHours: '',
  },
  loginBanner: {
    imageUrl: '',
  },
};
