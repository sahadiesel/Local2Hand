import { describe, expect, it } from 'vitest';
import { EXPO_GO_OTP_MESSAGE, phoneOtpBlockedMessage, phoneSmsErrorText, phoneSmsRequest, resolvePhoneAuthRuntime } from './phoneOtp';

describe('phone OTP runtime', () => {
  it('blocks Expo Go with the Thai notice and lets a native build continue', () => {
    expect(phoneOtpBlockedMessage('expo-go')).toBe(EXPO_GO_OTP_MESSAGE);
    expect(EXPO_GO_OTP_MESSAGE).toContain('Expo Go');
    expect(EXPO_GO_OTP_MESSAGE).toContain('.apk');
    expect(phoneOtpBlockedMessage('native')).toBeNull();
  });

  it('treats a release apk as native and Expo Go as blocked', () => {
    expect(resolvePhoneAuthRuntime({ appOwnership: null, executionEnvironment: 'bare' })).toBe('native');
    expect(resolvePhoneAuthRuntime({ appOwnership: null, executionEnvironment: 'standalone' })).toBe('native');
    expect(resolvePhoneAuthRuntime({ appOwnership: 'expo', executionEnvironment: 'storeClient' })).toBe('expo-go');
    expect(resolvePhoneAuthRuntime({ appOwnership: null, executionEnvironment: 'storeClient' })).toBe('expo-go');
  });

  it('builds a web recaptcha SMS request and maps provider errors', () => {
    expect(phoneSmsRequest('+66812345678', 'token-1')).toEqual({
      phoneNumber: '+66812345678',
      recaptchaToken: 'token-1',
      clientType: 'CLIENT_TYPE_WEB',
    });
    expect(phoneSmsErrorText('OPERATION_NOT_ALLOWED')).toContain('Firebase');
    expect(phoneSmsErrorText('OPERATION_NOT_ALLOWED : SMS region disabled')).toContain('ประเทศ');
    expect(phoneSmsErrorText('TOO_MANY_ATTEMPTS_TRY_LATER')).toContain('บ่อย');
  });
});