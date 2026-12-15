import { describe, expect, it } from 'vitest';
import { EXPO_GO_OTP_MESSAGE, phoneOtpBlockedMessage } from './phoneOtp';

describe('phone OTP runtime', () => {
  it('blocks Expo Go with the Thai notice and lets a native build continue', () => {
    expect(phoneOtpBlockedMessage('expo-go')).toBe(EXPO_GO_OTP_MESSAGE);
    expect(EXPO_GO_OTP_MESSAGE).toContain('Expo Go');
    expect(EXPO_GO_OTP_MESSAGE).toContain('.apk');
    expect(phoneOtpBlockedMessage('native')).toBeNull();
  });
});