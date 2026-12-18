import { describe, expect, it } from 'vitest';
import type { PickupPlace } from '../types/schema';
import { decisionReason, memberAccess, passwordIssue, phoneMemberEmail, pickupPlacesIssue, registrationIssue, signupChannelLabel } from './membership';
import { readPrivateProfile } from '../types/schema';

function place(id: string): PickupPlace {
  return { id, label: id, exactAddress: 'บ้าน', note: '', location: { lat: 7, lng: 100 } };
}

describe('membership access', () => {
  it('keeps a buyer out until approval and lets an assigned operator in', () => {
    expect(memberAccess(null)).toBe('unregistered');
    expect(memberAccess({ roles: ['buyer'], verificationStatus: null })).toBe('pending');
    expect(memberAccess({ roles: ['buyer'], verificationStatus: 'PENDING' })).toBe('pending');
    expect(memberAccess({ roles: ['seller'], verificationStatus: 'REJECTED' })).toBe('blocked');
    expect(memberAccess({ roles: ['buyer'], verificationStatus: 'SUSPENDED' })).toBe('blocked');
    expect(memberAccess({ roles: ['buyer'], verificationStatus: 'APPROVED' })).toBe('app');
    expect(memberAccess({ roles: ['driver'], verificationStatus: null })).toBe('pending');
    expect(memberAccess({ roles: ['branch_admin'], verificationStatus: 'PENDING' })).toBe('pending');
    expect(memberAccess({ roles: ['driver'], verificationStatus: 'APPROVED' })).toBe('app');
    expect(memberAccess({ roles: ['admin', 'buyer'], verificationStatus: 'PENDING' })).toBe('app');
  });

  it('hides the phone password behind a member email and rejects a short password', () => {
    expect(phoneMemberEmail('+66812345678')).toBe('p66812345678@phone.local2hand.app');
    expect(phoneMemberEmail('0812345678')).toBeNull();
    expect(passwordIssue('12345')).toContain('6');
    expect(passwordIssue('123456')).toBeNull();
  });

  it('allows five pickup places and requires one default', () => {
    const five = ['1', '2', '3', '4', '5'].map(place);
    expect(pickupPlacesIssue(five, '3')).toBeNull();
    expect(pickupPlacesIssue([...five, place('6')], '1')).toContain('5');
    expect(pickupPlacesIssue(five, 'missing')).toContain('เริ่มต้น');
    expect(pickupPlacesIssue([], '1')).toContain('1');
  });

  it('shows the private rejection reason and falls back to the newest history note', () => {
    expect(decisionReason('เลขบัตรไม่ชัด', [{ reason: 'เก่า' }])).toBe('เลขบัตรไม่ชัด');
    expect(decisionReason('  ', [{ reason: null }, { reason: 'รูปมืด' }])).toBe('รูปมืด');
    expect(decisionReason(null, [])).toBe('');
  });

  it('names the signup channel and blocks an incomplete registration', () => {
    expect(signupChannelLabel('google')).toBe('Gmail');
    expect(signupChannelLabel(null)).toBe('ไม่ทราบช่องทาง');
    const ready = {
      firstName: 'สมชาย',
      lastName: 'ใจดี',
      phone: '0812345678',
      exactAddress: 'หาดใหญ่',
      hasLocation: true,
      branchId: 'hatyai',
      hasNationalId: true,
      buyer: true,
      seller: false,
      driver: false,
      bankCode: '',
      accountNumber: '',
      accountName: '',
      hasDriverLicense: false,
    };
    expect(registrationIssue(ready)).toBeNull();
    expect(registrationIssue({ ...ready, firstName: ' ' })).toContain('ชื่อ');
    expect(registrationIssue({ ...ready, seller: true })).toContain('ผู้ขาย');
    expect(registrationIssue({ ...ready, seller: true, bankCode: 'KBANK', accountNumber: '1', accountName: 'สมชาย' })).toBeNull();
    expect(registrationIssue({ ...ready, driver: true })).toContain('ใบขับขี่');
    expect(registrationIssue({ ...ready, buyer: false, seller: false, driver: false })).toContain('บทบาท');
  });

  it('reads an older single pin as one default pickup place', () => {
    const record = readPrivateProfile({
      exactAddress: 'ซอย 1',
      location: { lat: 7.01, lng: 100.47 },
    });
    expect(record.pickupPlaces).toEqual([
      { id: 'home', label: 'จุดรับของ', exactAddress: 'ซอย 1', note: '', location: { lat: 7.01, lng: 100.47 } },
    ]);
    expect(record.defaultPickupId).toBe('home');
    expect(readPrivateProfile({ activeDriverIds: [] }).pickupPlaces).toEqual([]);
  });
});
