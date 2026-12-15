/** Shown instead of the Expo Go crash `undefined is not a function`. */
export const EXPO_GO_OTP_MESSAGE = 'โหมดทดสอบบน Expo Go ไม่รองรับ SMS OTP กรุณาใช้อีเมลทดสอบ หรือใช้งานผ่านไฟล์ .apk';

export type PhoneAuthRuntime = 'expo-go' | 'native';

/** Expo Go has no browser reCAPTCHA DOM. A standalone `.apk` can send the SMS. */
export function phoneOtpBlockedMessage(runtime: PhoneAuthRuntime): string | null {
  if (runtime === 'expo-go') return EXPO_GO_OTP_MESSAGE;
  return null;
}
