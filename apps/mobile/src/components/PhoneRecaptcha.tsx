import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { phoneSmsErrorText } from '@local2hand/shared';
import { colors } from '../theme';

export type PhoneRecaptchaHandle = {
  verify: (phoneE164: string) => Promise<string>;
};

const CHROME_AGENT = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function recaptchaHtml(input: { apiKey: string; authDomain: string; phoneNumber: string }): string {
  const payload = JSON.stringify(input).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    body { font-family: sans-serif; margin: 16px; color: #1c1917; }
    #status { color: #57534e; }
  </style>
</head>
<body>
  <p id="status">กำลังเตรียมการยืนยัน…</p>
  <div id="recaptcha"></div>
  <script>
    const input = ${payload};
    function report(message) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
    function fail(code) {
      report({ type: 'error', message: String(code || 'ส่งรหัสไม่สำเร็จ') });
    }
    async function onSolved(token) {
      document.getElementById('status').textContent = 'กำลังส่งรหัส SMS…';
      try {
        const body = {
          phoneNumber: input.phoneNumber,
          recaptchaToken: token,
          clientType: 'CLIENT_TYPE_WEB'
        };
        const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=' + encodeURIComponent(input.apiKey), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await response.json();
        if (!response.ok || !data.sessionInfo) {
          const message = data && data.error && data.error.message;
          const detail = data && data.error && data.error.errors && data.error.errors[0] && data.error.errors[0].message;
          fail([message, detail].filter(Boolean).join(' '));
          return;
        }
        report({ type: 'session', sessionInfo: data.sessionInfo });
      } catch (error) {
        fail(error && error.message);
      }
    }
    function onRecaptchaLoad() {
      if (!window.grecaptcha || typeof grecaptcha.render !== 'function') {
        fail('โหลดการยืนยันไม่สำเร็จ');
        return;
      }
      fetch('https://identitytoolkit.googleapis.com/v1/recaptchaParams?key=' + encodeURIComponent(input.apiKey))
        .then((response) => response.json())
        .then((data) => {
          if (!data.recaptchaSiteKey) {
            fail('ยังตั้งค่า reCAPTCHA ของ Firebase ไม่ครบ');
            return;
          }
          document.getElementById('status').textContent = 'ยืนยันว่าไม่ใช่โปรแกรมอัตโนมัติ';
          grecaptcha.render('recaptcha', {
            sitekey: data.recaptchaSiteKey,
            callback: onSolved,
            'expired-callback': () => fail('การยืนยันหมดอายุ')
          });
        })
        .catch((error) => fail(error && error.message));
    }
  </script>
  <script src="https://www.google.com/recaptcha/api.js?onload=onRecaptchaLoad&render=explicit"></script>
</body>
</html>`;
}

export const PhoneRecaptcha = forwardRef<PhoneRecaptchaHandle, { apiKey: string; authDomain: string }>(
  function PhoneRecaptcha({ apiKey, authDomain }, ref) {
    const pending = useRef<{ resolve: (sessionInfo: string) => void; reject: (error: Error) => void } | null>(null);
    const [visible, setVisible] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [html, setHtml] = useState('');

    function settleError(message: string) {
      const text = phoneSmsErrorText(message);
      pending.current?.reject(new Error(text === 'ส่งรหัสไม่สำเร็จ' && message && !message.includes('ส่งรหัส') ? message : text));
      pending.current = null;
      setVisible(false);
    }

    function cancel() {
      pending.current?.reject(new Error('ยกเลิกการยืนยันตัวตน'));
      pending.current = null;
      setVisible(false);
    }

    useImperativeHandle(ref, () => ({
      verify(phoneE164: string) {
        setHtml(recaptchaHtml({ apiKey, authDomain, phoneNumber: phoneE164 }));
        setAttempt((value) => value + 1);
        setVisible(true);
        return new Promise((resolve, reject) => {
          pending.current = { resolve, reject };
        });
      },
    }));

    return (
      <Modal visible={visible} animationType="slide" onRequestClose={cancel}>
        <View style={styles.bar}>
          <Pressable onPress={cancel}><Text style={styles.cancel}>ยกเลิก</Text></Pressable>
          <Text style={styles.title}>ยืนยันเบอร์โทร</Text>
        </View>
        {html ? (
          <WebView
            key={attempt}
            originWhitelist={['*']}
            source={{ html, baseUrl: `https://${authDomain}` }}
            userAgent={CHROME_AGENT}
            javaScriptEnabled
            domStorageEnabled
            thirdPartyCookiesEnabled
            sharedCookiesEnabled
            setSupportMultipleWindows={false}
            onError={() => settleError('เปิดหน้ายืนยันไม่สำเร็จ')}
            onMessage={(event) => {
              try {
                const data = JSON.parse(event.nativeEvent.data) as { type?: string; sessionInfo?: string; message?: string };
                if (data.type === 'session' && data.sessionInfo) {
                  pending.current?.resolve(data.sessionInfo);
                  pending.current = null;
                  setVisible(false);
                } else if (data.type === 'error') {
                  settleError(data.message || 'ส่งรหัสไม่สำเร็จ');
                }
              } catch {
                settleError('ส่งรหัสไม่สำเร็จ');
              }
            }}
          />
        ) : null}
      </Modal>
    );
  },
);

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 8,
  },
  cancel: { color: colors.danger, fontSize: 16 },
  title: { color: colors.ink, fontSize: 16, fontWeight: '700' },
});
