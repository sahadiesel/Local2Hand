import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import { getFirebaseConfig } from '../firebase/client';
import {
  CHROME_AGENT,
  googleAuthUrl,
  googleWebClientId,
  readGoogleRedirect,
  signInWithGoogleIdToken,
} from '../lib/googleSignIn';
import { colors } from '../theme';

export type GoogleSignInHandle = {
  signIn: () => Promise<'ok' | 'cancelled'>;
};

const REPORT_HANDLER = `
  (function () {
    function report() {
      try {
        if (window.ReactNativeWebView && String(location.href).indexOf('__/auth/handler') !== -1) {
          window.ReactNativeWebView.postMessage(String(location.href));
        }
      } catch (e) {}
    }
    report();
    setTimeout(report, 400);
  })();
  true;
`;

function makeNonce(): string {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const GoogleSignInWeb = forwardRef<GoogleSignInHandle>(function GoogleSignInWeb(_, ref) {
  const pending = useRef<{ resolve: (result: 'ok' | 'cancelled') => void; reject: (error: Error) => void } | null>(null);
  const nonce = useRef('');
  const finishing = useRef(false);
  const web = useRef<WebView<object>>(null);
  const [visible, setVisible] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState('');

  function close(result: 'ok' | 'cancelled') {
    pending.current?.resolve(result);
    pending.current = null;
    finishing.current = false;
    setVisible(false);
  }

  function fail(message: string) {
    pending.current?.reject(new Error(message));
    pending.current = null;
    finishing.current = false;
    setVisible(false);
  }

  function consume(nextUrl: string): boolean {
    const read = readGoogleRedirect(nextUrl, nonce.current);
    if (read.kind === 'pending') return true;
    if (finishing.current) return false;
    finishing.current = true;
    if (read.kind === 'cancel') close('cancelled');
    else if (read.kind === 'error') fail(read.message);
    else {
      void signInWithGoogleIdToken(read.idToken, read.name).then(
        () => close('ok'),
        (error: unknown) => fail(error instanceof Error ? error.message : 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ'),
      );
    }
    return false;
  }

  useImperativeHandle(ref, () => ({
    signIn() {
      const clientId = googleWebClientId();
      if (!clientId) return Promise.reject(new Error('ยังไม่ได้ตั้งค่า Google ในแอป'));
      const authDomain = getFirebaseConfig().authDomain;
      if (!authDomain) return Promise.reject(new Error('ยังไม่ได้ตั้งค่า Firebase ในแอป'));
      nonce.current = makeNonce();
      finishing.current = false;
      setUrl(googleAuthUrl(clientId, authDomain, nonce.current));
      setAttempt((value) => value + 1);
      setVisible(true);
      return new Promise((resolve, reject) => {
        pending.current = { resolve, reject };
      });
    },
  }));

  function onNavigation(state: WebViewNavigation) {
    if (!consume(state.url)) return;
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => close('cancelled')}>
      <View style={styles.bar}>
        <Pressable onPress={() => close('cancelled')}>
          <Text style={styles.cancel}>ยกเลิก</Text>
        </Pressable>
        <Text style={styles.title}>เข้าสู่ระบบด้วย Google</Text>
      </View>
      {url ? (
        <WebView<object>
          ref={web}
          key={attempt}
          source={{ uri: url }}
          userAgent={CHROME_AGENT}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          thirdPartyCookiesEnabled
          sharedCookiesEnabled
          setSupportMultipleWindows={false}
          injectedJavaScript={REPORT_HANDLER}
          onMessage={(event) => {
            consume(event.nativeEvent.data);
          }}
          onShouldStartLoadWithRequest={(request) => {
            consume(request.url);
            return !request.url.startsWith('intent:');
          }}
          onNavigationStateChange={onNavigation}
          onLoadEnd={() => web.current?.injectJavaScript(REPORT_HANDLER)}
          onError={() => fail('เปิดหน้า Google ไม่สำเร็จ')}
        />
      ) : null}
    </Modal>
  );
});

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
