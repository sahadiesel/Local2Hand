import { describe, expect, it } from 'vitest';
import { businessRules, parseBusinessRules } from './businessRules';
import { calcCommission, calcDeliveryFee } from '../utils/pricing';

describe('parseBusinessRules', () => {
  it('returns the code defaults when Firestore has no document', () => {
    expect(parseBusinessRules(undefined)).toEqual(businessRules);
    expect(parseBusinessRules(null)).toEqual(businessRules);
  });

  it('overrides hub, radius, and rates and keeps missing fields on the fallback', () => {
    const parsed = parseBusinessRules({
      hub: { lat: 7.01, lng: 100.5 },
      serviceRadiusKm: 12,
      minCommissionThb: 80,
      sizeSurchargeThb: { L: 25 },
    });
    expect(parsed.hub.lat).toBe(7.01);
    expect(parsed.hub.label).toBe(businessRules.hub.label);
    expect(parsed.serviceRadiusKm).toBe(12);
    expect(parsed.minCommissionThb).toBe(80);
    expect(parsed.commissionRate).toBe(0.1);
    expect(parsed.sizeSurchargeThb).toEqual({ S: 0, M: 0, L: 25 });
    expect(parsed.kshop.merchantRef).toBe(businessRules.kshop.merchantRef);
    expect(parsed.kshop.rawQrPayload).toBe('');
  });

  it('keeps a K SHOP raw QR payload and drops a blank or oversized one', () => {
    expect(parseBusinessRules({ kshop: { rawQrPayload: ' 000201010212 ' } }).kshop.rawQrPayload).toBe('000201010212');
    expect(parseBusinessRules({ kshop: { rawQrPayload: '   ' } }).kshop.rawQrPayload).toBe('');
    expect(parseBusinessRules({ kshop: { rawQrPayload: 'x'.repeat(1001) } }).kshop.rawQrPayload).toBe('');
  });

  it('treats a commission above 1 as a percent', () => {
    const parsed = parseBusinessRules({ commissionRate: 10 });
    expect(parsed.commissionRate).toBeCloseTo(0.1);
    expect(calcCommission(1000, parsed)).toBe(100);
  });

  it('drops out-of-range numbers back to the fallback', () => {
    const parsed = parseBusinessRules({
      hub: { lat: 120, lng: 100.47 },
      serviceRadiusKm: -5,
      deliveryRatePerKm: 3,
    });
    expect(parsed.hub.lat).toBe(businessRules.hub.lat);
    expect(parsed.serviceRadiusKm).toBe(businessRules.serviceRadiusKm);
    expect(calcDeliveryFee(2.2, 'M', parsed)).toBe(9);
  });

  it('keeps a whole-hour claim window and the receipt letterhead', () => {
    expect(businessRules.claimWindowHours).toBe(24);
    expect(businessRules.receiptIssuer.name).toBe('Local2Hand');
    const parsed = parseBusinessRules({
      claimWindowHours: 48,
      receiptIssuer: { name: 'ร้านทดสอบ', address: 'หาดใหญ่', phone: '074000000', taxId: '123', footerNote: 'ขอบคุณ' },
    });
    expect(parsed.claimWindowHours).toBe(48);
    expect(parsed.receiptIssuer).toEqual({
      name: 'ร้านทดสอบ',
      address: 'หาดใหญ่',
      phone: '074000000',
      taxId: '123',
      footerNote: 'ขอบคุณ',
    });
    expect(parseBusinessRules({ claimWindowHours: 0, receiptIssuer: { name: '  ' } }).claimWindowHours).toBe(24);
    expect(parseBusinessRules({ claimWindowHours: 0, receiptIssuer: { name: '  ' } }).receiptIssuer.name).toBe('Local2Hand');
  });

  it('reads the public platform contact and drops a LINE link that is not https', () => {
    expect(businessRules.platformContact).toEqual({ phone: '', lineOaId: '', lineOaUrl: '', supportHours: '' });
    const parsed = parseBusinessRules({
      platformContact: {
        phone: ' 081-234-5678 ',
        lineOaId: ' @local2hand ',
        lineOaUrl: ' https://line.me/R/ti/p/@local2hand ',
        supportHours: 'ทุกวัน 09:00–18:00',
      },
    });
    expect(parsed.platformContact).toEqual({
      phone: '081-234-5678',
      lineOaId: '@local2hand',
      lineOaUrl: 'https://line.me/R/ti/p/@local2hand',
      supportHours: 'ทุกวัน 09:00–18:00',
    });
    expect(parseBusinessRules({ platformContact: { lineOaUrl: 'http://line.me/evil' } }).platformContact.lineOaUrl).toBe('');
    expect(parseBusinessRules({ platformContact: { lineOaUrl: `https://line.me/${'a'.repeat(300)}` } }).platformContact.lineOaUrl).toBe('');
  });

  it('keeps an https login banner and drops anything else', () => {
    expect(businessRules.loginBanner.imageUrl).toBe('');
    const url = 'https://firebasestorage.googleapis.com/v0/b/app/o/login_banner%2Fcurrent.jpg?alt=media&token=abc';
    expect(parseBusinessRules({ loginBanner: { imageUrl: ` ${url} ` } }).loginBanner.imageUrl).toBe(url);
    expect(parseBusinessRules({ loginBanner: { imageUrl: 'http://example.com/a.jpg' } }).loginBanner.imageUrl).toBe('');
    expect(parseBusinessRules({ loginBanner: { imageUrl: 'https://example.com/a b.jpg' } }).loginBanner.imageUrl).toBe('');
  });
});
