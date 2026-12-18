/** Shown instead of the Expo Go crash `undefined is not a function`. */
export const EXPO_GO_OTP_MESSAGE = 'โหมดทดสอบบน Expo Go ไม่รองรับ SMS OTP กรุณาใช้อีเมลทดสอบ หรือใช้งานผ่านไฟล์ .apk';

export type PhoneAuthRuntime = 'expo-go' | 'native';

/**
 * A release `.apk` from this repo reports `executionEnvironment` `bare` or `standalone`.
 * `Constants.expoGoConfig` is the embedded app config on that build, so it is not a signal.
 * Expo Go reports `appOwnership` `expo` or `executionEnvironment` `storeClient`.
 */
export function resolvePhoneAuthRuntime(input: {
  appOwnership: string | null | undefined;
  executionEnvironment: string | null | undefined;
}): PhoneAuthRuntime {
  if (input.appOwnership === 'expo' || input.executionEnvironment === 'storeClient') return 'expo-go';
  return 'native';
}

/** Expo Go has no browser reCAPTCHA DOM. A standalone `.apk` can send the SMS. */
export function phoneOtpBlockedMessage(runtime: PhoneAuthRuntime): string | null {
  if (runtime === 'expo-go') return EXPO_GO_OTP_MESSAGE;
  return null;
}

/** Body for Identity Toolkit `accounts:sendVerificationCode` after a web reCAPTCHA token. */
export function phoneSmsRequest(phoneNumber: string, recaptchaToken: string): {
  phoneNumber: string;
  recaptchaToken: string;
  clientType: 'CLIENT_TYPE_WEB';
} {
  return { phoneNumber, recaptchaToken, clientType: 'CLIENT_TYPE_WEB' };
}

/** Thai text for an Identity Toolkit phone-auth error code. */
export function phoneSmsErrorText(code: string): string {
  if (code.includes('INVALID_PHONE_NUMBER')) return 'เบอร์โทรไม่ถูกต้อง';
  if (code.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) return 'ขอรหัสบ่อยเกินไป ลองใหม่ภายหลัง';
  if (code.includes('CAPTCHA_CHECK_FAILED') || code.includes('INVALID_RECAPTCHA_TOKEN')) return 'ยืนยันตัวตนไม่ผ่าน ลองใหม่อีกครั้ง';
  if (code.includes('OPERATION_NOT_ALLOWED') && /region/i.test(code)) return 'Firebase ยังไม่เปิดส่ง SMS ไปประเทศนี้';
  if (code.includes('OPERATION_NOT_ALLOWED')) return 'ยังไม่ได้เปิดการเข้าสู่ระบบด้วยเบอร์โทรใน Firebase';
  if (code.includes('INVALID_APP_CREDENTIAL') || code.includes('MISSING_CLIENT_IDENTIFIER')) {
    return 'Firebase ยังไม่ยอมรับแอปนี้ ตรวจโดเมน auth และ SHA ของแอป';
  }
  return 'ส่งรหัสไม่สำเร็จ';
}
