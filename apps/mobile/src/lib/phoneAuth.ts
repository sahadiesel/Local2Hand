import Constants from 'expo-constants';
import { phoneOtpBlockedMessage, resolvePhoneAuthRuntime, type PhoneAuthRuntime } from '@local2hand/shared';

/**
 * Expo Go has no browser reCAPTCHA, so `signInWithPhoneNumber` throws
 * `undefined is not a function`. A release `.apk` keeps the WebView verifier.
 * Do not use `Constants.expoGoConfig`: on this bare build it is the embedded app config.
 */
export function phoneAuthRuntime(): PhoneAuthRuntime {
  return resolvePhoneAuthRuntime({
    appOwnership: Constants.appOwnership,
    executionEnvironment: Constants.executionEnvironment,
  });
}

export function expoGoOtpMessage(): string | null {
  return phoneOtpBlockedMessage(phoneAuthRuntime());
}
