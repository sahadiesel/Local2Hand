import React, { useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from 'firebase/auth';
import { displayNameIssueText, inspectDisplayName } from '@local2hand/shared';
import { setPendingDisplayName } from '../auth/AuthContext';
import { Choice, Field, Notice, PrimaryButton } from '../components/ui';
import { PhoneRecaptcha, type PhoneRecaptchaHandle } from '../components/PhoneRecaptcha';
import { callableMessage, getFirebaseConfig, isFirebaseConfigured, requireAuth } from '../firebase/client';
import { toE164Thai } from '../lib/catalog';
import { expoGoOtpMessage, phoneAuthRuntime } from '../lib/phoneAuth';
import { colors, space } from '../theme';

export function LoginScreen() {
  const [mode, setMode] = useState<'phone' | 'email'>('email');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signupName, setSignupName] = useState('');
  const [nameError, setNameError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const recaptcha = useRef<PhoneRecaptchaHandle>(null);

  async function sendCode() {
    const blocked = expoGoOtpMessage();
    if (blocked) {
      Alert.alert('ส่งรหัส OTP ไม่ได้', blocked);
      return;
    }
    const e164 = toE164Thai(phone);
    if (!e164) {
      Alert.alert('เบอร์ไม่ถูกต้อง', 'ใส่เบอร์ไทย 9–10 หลัก เช่น 0812345678');
      return;
    }
    const verifier = recaptcha.current;
    if (!verifier || typeof verifier.verify !== 'function') {
      Alert.alert('ส่งรหัส OTP ไม่ได้', 'ยืนยันตัวตนก่อนส่งรหัสไม่สำเร็จ ลองอีกครั้งจากไฟล์ .apk');
      return;
    }
    setBusy(true);
    try {
      const result = await signInWithPhoneNumber(requireAuth(), e164, verifier);
      setConfirmation(result);
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      const fallback = phoneAuthRuntime() === 'expo-go' && /is not a function/i.test(raw)
        ? expoGoOtpMessage()
        : null;
      Alert.alert('ส่งรหัสไม่สำเร็จ', fallback ?? callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode() {
    if (!confirmation || code.trim().length < 4) {
      Alert.alert('รหัสไม่ครบ', 'ใส่รหัส OTP ที่ได้รับ');
      return;
    }
    setBusy(true);
    try {
      await confirmation.confirm(code.trim());
    } catch (error) {
      Alert.alert('รหัสไม่ถูกต้อง', callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function emailAuth(create: boolean) {
    if (!email.includes('@') || password.length < 6) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใช้อีเมลจริง และรหัสผ่านอย่างน้อย 6 ตัว');
      return;
    }
    if (create) {
      const issue = inspectDisplayName(signupName);
      if (issue) {
        setNameError(displayNameIssueText(issue));
        return;
      }
      setPendingDisplayName(signupName);
    } else {
      setPendingDisplayName('');
    }
    setBusy(true);
    try {
      const auth = requireAuth();
      if (create) await createUserWithEmailAndPassword(auth, email.trim(), password);
      else await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (error) {
      setPendingDisplayName('');
      Alert.alert(create ? 'สมัครไม่สำเร็จ' : 'เข้าสู่ระบบไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (!isFirebaseConfigured()) {
    return (
      <ScrollView contentContainerStyle={styles.page}>
        <Text style={styles.brand}>Local2Hand</Text>
        <Notice
          tone="warn"
          text="ยังไม่มีค่า Firebase คัดลอก apps/mobile/.env.example เป็น apps/mobile/.env แล้วใส่ EXPO_PUBLIC_FIREBASE_* จากโปรเจกต์ local2hand-131269 จากนั้นเปิดแอปใหม่"
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Text style={styles.brand}>Local2Hand</Text>
      <Text style={styles.lead}>ซื้อขายของมือสองใกล้บ้านคุณ โดยไม่เปิดเผยเบอร์โทร</Text>
      <View style={styles.row}>
        <Choice label="อีเมลทดสอบ" selected={mode === 'email'} onPress={() => setMode('email')} />
        <Choice label="เบอร์โทร OTP" selected={mode === 'phone'} onPress={() => setMode('phone')} />
      </View>
      {mode === 'email' ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>เข้าสู่ระบบด้วยอีเมล (ทดสอบบน Expo Go)</Text>
          <Field label="อีเมล" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
          <Field label="รหัสผ่าน" secureTextEntry value={password} onChangeText={setPassword} />
          <Field
            label="ชื่อที่แสดงผล *"
            value={signupName}
            onChangeText={(value) => {
              setSignupName(value);
              setNameError('');
            }}
            placeholder="กรอกชื่อที่ต้องการแสดงในแอป (จำเป็น)"
          />
          {nameError ? <Text style={styles.nameError}>{nameError}</Text> : null}
          <Text style={styles.hint}>ช่องชื่อใช้ตอนกดสมัคร ถ้าเข้าด้วยเบอร์โทร ให้ไปกรอกชื่อในหน้าโปรไฟล์หลังเข้าสู่ระบบ</Text>
          <PrimaryButton label="เข้าสู่ระบบ" onPress={() => emailAuth(false)} busy={busy} />
          <PrimaryButton label="สมัครสมาชิกใหม่" onPress={() => emailAuth(true)} busy={busy} />
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>เข้าสู่ระบบด้วยเบอร์โทร</Text>
          {expoGoOtpMessage() ? <Notice tone="warn" text={expoGoOtpMessage() ?? ''} /> : null}
          <Field label="เบอร์โทร" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="0812345678" />
          <PrimaryButton label="ส่งรหัส OTP" onPress={sendCode} busy={busy} />
          <Field label="รหัส OTP" keyboardType="number-pad" value={code} onChangeText={setCode} />
          <PrimaryButton label="ยืนยันรหัส" onPress={confirmCode} disabled={!confirmation} busy={busy} />
          <Text style={styles.hint}>ต้องเปิด Phone provider ใน Firebase ก่อน ถ้าอยู่บน Expo Go ใช้อีเมลทดสอบได้ทันที</Text>
        </View>
      )}
      <PhoneRecaptcha ref={recaptcha} config={getFirebaseConfig()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: space.md, padding: space.lg, paddingTop: 64 },
  brand: { color: colors.greenDark, fontSize: 32, fontWeight: '800' },
  lead: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 12, padding: space.md },
  cardTitle: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  nameError: { color: colors.danger, fontSize: 14, fontWeight: '700' },
});
