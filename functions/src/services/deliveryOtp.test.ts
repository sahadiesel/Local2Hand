import { describe, expect, it } from 'vitest';
import { deliveryOtpMatches, generateDeliveryOtp, hashDeliveryOtp } from './deliveryOtp';

const PEPPER = 'phase4-delivery-otp-pepper';

describe('delivery OTP', () => {
  it('creates a 4-digit code and a stable HMAC', () => {
    for (let index = 0; index < 30; index += 1) {
      expect(generateDeliveryOtp()).toMatch(/^\d{4}$/);
    }
    const hash = hashDeliveryOtp('0420', PEPPER);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashDeliveryOtp('0420', PEPPER)).toBe(hash);
    expect(hashDeliveryOtp('0420', `${PEPPER}-other`)).not.toBe(hash);
  });

  it('accepts the matching code and rejects a wrong one', () => {
    const hash = hashDeliveryOtp('1234', PEPPER);
    expect(deliveryOtpMatches('1234', hash, PEPPER)).toBe(true);
    expect(deliveryOtpMatches('1235', hash, PEPPER)).toBe(false);
    expect(deliveryOtpMatches('1234', hash, `${PEPPER}-other`)).toBe(false);
    expect(deliveryOtpMatches('12', hash, PEPPER)).toBe(false);
    expect(deliveryOtpMatches('1234', 'abcd', PEPPER)).toBe(false);
  });

  it('refuses a short pepper instead of storing a weak hash', () => {
    expect(() => hashDeliveryOtp('1234', 'short')).toThrow(/pepper/i);
    expect(deliveryOtpMatches('1234', hashDeliveryOtp('1234', PEPPER), 'short')).toBe(false);
  });
});
