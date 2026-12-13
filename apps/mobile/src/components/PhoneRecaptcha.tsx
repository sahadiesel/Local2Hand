import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { colors } from '../theme';

export type PhoneRecaptchaHandle = {
  type: 'recaptcha';
  verify: () => Promise<string>;
};

function recaptchaHtml(config: Record<string, string>): string {
  const payload = JSON.stringify({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId,
  });
  return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <script src="https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js"></script>
  <script src="https://www.gstatic.com/firebasejs/11.10.0/firebase-auth-compat.js"></script>
</head>
<body>
  <p style="font-family:sans-serif">ยืนยันว่าไม่ใช่โปรแกรมอัตโนมัติ</p>
  <div id="recaptcha"></div>
  <script>
    const config = ${payload};
    firebase.initializeApp(config);
    const verifier = new firebase.auth.RecaptchaVerifier('recaptcha', {
      size: 'normal',
      callback: (token) => {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'token', token }));
      },
      'expired-callback': () => {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', message: 'การยืนยันหมดอายุ' }));
      }
    });
    verifier.render().catch((error) => {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'error', message: String(error && error.message || error) }));
    });
  </script>
</body>
</html>`;
}

export const PhoneRecaptcha = forwardRef<PhoneRecaptchaHandle, { config: Record<string, string> }>(
  function PhoneRecaptcha({ config }, ref) {
    const pending = useRef<{ resolve: (token: string) => void; reject: (error: Error) => void } | null>(null);
    const [visible, setVisible] = useState(false);
    const [attempt, setAttempt] = useState(0);

    function cancel() {
      pending.current?.reject(new Error('ยกเลิกการยืนยันตัวตน'));
      pending.current = null;
      setVisible(false);
    }

    useImperativeHandle(ref, () => ({
      type: 'recaptcha' as const,
      verify() {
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
        <WebView
          key={attempt}
          originWhitelist={['*']}
          source={{ html: recaptchaHtml(config), baseUrl: `https://${config.authDomain}` }}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          onMessage={(event) => {
            try {
              const data = JSON.parse(event.nativeEvent.data) as { type?: string; token?: string; message?: string };
              if (data.type === 'token' && data.token) {
                pending.current?.resolve(data.token);
                pending.current = null;
                setVisible(false);
              } else if (data.type === 'error') {
                pending.current?.reject(new Error(data.message || 'ยืนยันตัวตนไม่สำเร็จ'));
                pending.current = null;
                setVisible(false);
              }
            } catch {
              pending.current?.reject(new Error('ยืนยันตัวตนไม่สำเร็จ'));
              pending.current = null;
              setVisible(false);
            }
          }}
        />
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
