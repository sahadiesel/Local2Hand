import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  createUserWithEmailAndPassword,
  PhoneAuthProvider,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { passwordIssue } from '@local2hand/shared';
import { setAuthIntent, setLoginNotice, setRegistrationHold, takeLoginNotice, useAuth } from '../auth/AuthContext';
import { BranchSelect } from '../components/BranchSelect';
import { Choice, Field, Notice, PrimaryButton } from '../components/ui';
import { GoogleSignInWeb, type GoogleSignInHandle } from '../components/GoogleSignInWeb';
import { PhoneRecaptcha, type PhoneRecaptchaHandle } from '../components/PhoneRecaptcha';
import { callableMessage, getFirebaseConfig, isFirebaseConfigured, requireAuth, requireDb } from '../firebase/client';
import { useActiveBranches } from '../lib/branches';
import { useBusinessRules } from '../lib/businessRules';
import { setPendingBranchId } from '../lib/membership';
import { toE164Thai } from '../lib/catalog';
import { attachPhonePassword, phoneHasPassword, signInWithPhonePassword } from '../lib/phonePassword';
import { colors, space } from '../theme';

type Pane = 'google' | 'email' | 'phone' | 'register' | 'forgot-phone';
type RegisterVia = 'google' | 'email' | 'phone';
type BusyAction = 'google' | 'email' | 'phone' | null;

function EntryButton({
  label,
  icon,
  selected,
  tone,
  onPress,
  disabled,
  busy,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  selected: boolean;
  tone: 'login' | 'register';
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const login = tone === 'login';
  const ink = selected ? '#fff' : login ? colors.greenDark : colors.warn;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || busy}
      style={[
        styles.entry,
        login ? styles.login : styles.register,
        selected && (login ? styles.loginOn : styles.registerOn),
        (disabled || busy) && styles.off,
      ]}
    >
      {busy ? <ActivityIndicator color={ink} /> : <Ionicons name={icon} size={20} color={ink} />}
      <Text style={[styles.entryText, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

function authAlert(error: unknown, fallback: string): string {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-login-credentials') {
    return fallback;
  }
  if (code === 'auth/email-already-in-use') return 'อีเมลนี้ลงทะเบียนแล้ว ให้เข้าสู่ระบบ';
  if (code === 'auth/too-many-requests') return 'ลองหลายครั้งเกินไป รอสักครู่แล้วลองใหม่';
  return callableMessage(error);
}

export function LoginScreen() {
  const { refresh, signOut } = useAuth();
  const [pane, setPane] = useState<Pane | null>(null);
  const [registerVia, setRegisterVia] = useState<RegisterVia>('email');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [sessionInfo, setSessionInfo] = useState<string | null>(null);
  const recaptcha = useRef<PhoneRecaptchaHandle>(null);
  const google = useRef<GoogleSignInHandle>(null);
  const { branches, ready: branchesReady, error: branchError } = useActiveBranches();
  const rules = useBusinessRules();
  const [bannerFailed, setBannerFailed] = useState(false);
  const bannerUrl = rules.loginBanner.imageUrl;
  const [registerBranch, setRegisterBranch] = useState('');
  const busy = busyAction !== null;

  useEffect(() => {
    setBannerFailed(false);
  }, [bannerUrl]);

  useEffect(() => {
    if (registerBranch || branches.length === 0) return;
    const home = branches.find((branch) => branch.isHeadquarters) ?? branches[0];
    setRegisterBranch(home.id);
  }, [branches, registerBranch]);

  useEffect(() => {
    const notice = takeLoginNotice();
    if (notice) Alert.alert('ยังไม่ได้เป็นสมาชิก', notice);
  }, []);

  function open(next: Pane) {
    setPane(next);
    setSessionInfo(null);
    setCode('');
  }

  async function googleAuth(intent: 'login' | 'register') {
    if (intent === 'login') setPendingBranchId('');
    setAuthIntent(intent);
    setBusyAction('google');
    try {
      await google.current?.signIn();
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      if (raw !== 'ยกเลิกการยืนยันตัวตน') Alert.alert('เข้าสู่ระบบด้วย Google ไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusyAction(null);
    }
  }

  async function emailLogin() {
    if (!email.includes('@') || password.length < 6) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใช้อีเมลและรหัสผ่านที่ลงทะเบียนไว้');
      return;
    }
    setAuthIntent('login');
    setBusyAction('email');
    try {
      await signInWithEmailAndPassword(requireAuth(), email.trim(), password);
    } catch (error) {
      Alert.alert('เข้าสู่ระบบไม่สำเร็จ', authAlert(error, 'ยังไม่ได้เป็นสมาชิก กรุณากดลงทะเบียน หรือรหัสผ่านไม่ถูกต้อง'));
    } finally {
      setBusyAction(null);
    }
  }

  async function emailReset() {
    if (!email.includes('@')) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใส่อีเมลที่ใช้ลงทะเบียน');
      return;
    }
    setBusyAction('email');
    try {
      await sendPasswordResetEmail(requireAuth(), email.trim());
      Alert.alert('ส่งลิงก์แล้ว', 'เปิดอีเมลเพื่อตั้งรหัสผ่านใหม่');
    } catch (error) {
      Alert.alert('ส่งลิงก์ไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusyAction(null);
    }
  }

  async function emailRegister() {
    const passwordProblem = passwordIssue(password);
    if (!email.includes('@') || passwordProblem) {
      Alert.alert('ข้อมูลไม่ครบ', passwordProblem ?? 'ใช้อีเมลจริง');
      return;
    }
    setAuthIntent('register');
    setRegistrationHold(true);
    setBusyAction('email');
    try {
      setPendingBranchId(registerBranch);
      await createUserWithEmailAndPassword(requireAuth(), email.trim(), password);
      await refresh();
    } catch (error) {
      Alert.alert('ลงทะเบียนไม่สำเร็จ', authAlert(error, 'ลงทะเบียนไม่สำเร็จ'));
    } finally {
      setRegistrationHold(false);
      setBusyAction(null);
    }
  }

  async function phoneLogin() {
    const e164 = toE164Thai(phone);
    const passwordProblem = passwordIssue(password);
    if (!e164 || passwordProblem) {
      Alert.alert('ข้อมูลไม่ครบ', passwordProblem ?? 'ใส่เบอร์ไทย 9–10 หลัก เช่น 0812345678');
      return;
    }
    setAuthIntent('login');
    setBusyAction('phone');
    try {
      await signInWithPhonePassword(e164, password);
    } catch (error) {
      Alert.alert('เข้าสู่ระบบไม่สำเร็จ', authAlert(error, 'ยังไม่ได้เป็นสมาชิก กรุณากดลงทะเบียน หรือรหัสผ่านไม่ถูกต้อง'));
    } finally {
      setBusyAction(null);
    }
  }

  async function sendCode() {
    const e164 = toE164Thai(phone);
    if (!e164) {
      Alert.alert('เบอร์ไม่ถูกต้อง', 'ใส่เบอร์ไทย 9–10 หลัก เช่น 0812345678');
      return;
    }
    const verifier = recaptcha.current;
    if (!verifier) {
      Alert.alert('ส่งรหัส OTP ไม่ได้', 'เปิดหน้ายืนยันตัวตนไม่สำเร็จ');
      return;
    }
    setBusyAction('phone');
    try {
      setSessionInfo(await verifier.verify(e164));
    } catch (error) {
      const raw = error instanceof Error ? error.message : '';
      if (raw !== 'ยกเลิกการยืนยันตัวตน') Alert.alert('ส่งรหัสไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusyAction(null);
    }
  }

  async function phoneRegister() {
    const e164 = toE164Thai(phone);
    const passwordProblem = passwordIssue(password);
    if (!e164 || !sessionInfo || code.trim().length < 4 || passwordProblem) {
      Alert.alert('ข้อมูลไม่ครบ', passwordProblem ?? 'ยืนยัน OTP แล้วตั้งรหัสผ่าน');
      return;
    }
    setAuthIntent('register');
    setRegistrationHold(true);
    setBusyAction('phone');
    try {
      await signInWithCredential(requireAuth(), PhoneAuthProvider.credential(sessionInfo, code.trim()));
      const signed = requireAuth().currentUser;
      if (!signed) throw new Error('ยืนยันเบอร์ไม่สำเร็จ');
      const snap = await getDoc(doc(requireDb(), 'users', signed.uid));
      const status = snap.exists() ? snap.get('verificationStatus') : null;
      if (snap.exists() && phoneHasPassword(signed) && status) {
        setLoginNotice('เบอร์นี้เป็นสมาชิกแล้ว ให้เข้าสู่ระบบด้วยรหัสผ่าน');
        await signOut();
        return;
      }
      await attachPhonePassword(signed, e164, password);
      setPendingBranchId(registerBranch);
      await refresh();
    } catch (error) {
      Alert.alert('ลงทะเบียนไม่สำเร็จ', callableMessage(error));
    } finally {
      setRegistrationHold(false);
      setBusyAction(null);
    }
  }

  async function phoneReset() {
    const e164 = toE164Thai(phone);
    const passwordProblem = passwordIssue(password);
    if (!e164 || !sessionInfo || code.trim().length < 4 || passwordProblem) {
      Alert.alert('ข้อมูลไม่ครบ', passwordProblem ?? 'ยืนยัน OTP แล้วตั้งรหัสผ่านใหม่');
      return;
    }
    setAuthIntent('login');
    setRegistrationHold(true);
    setBusyAction('phone');
    try {
      await signInWithCredential(requireAuth(), PhoneAuthProvider.credential(sessionInfo, code.trim()));
      const signed = requireAuth().currentUser;
      if (!signed) throw new Error('ยืนยันเบอร์ไม่สำเร็จ');
      const snap = await getDoc(doc(requireDb(), 'users', signed.uid));
      if (!snap.exists()) {
        setLoginNotice('ยังไม่ได้เป็นสมาชิก กรุณากดลงทะเบียน');
        await signOut();
        return;
      }
      await attachPhonePassword(signed, e164, password);
      await refresh();
      Alert.alert('ตั้งรหัสผ่านแล้ว', 'ครั้งถัดไปเข้าด้วยเบอร์และรหัสผ่านนี้');
    } catch (error) {
      Alert.alert('ตั้งรหัสผ่านไม่สำเร็จ', callableMessage(error));
    } finally {
      setRegistrationHold(false);
      setBusyAction(null);
    }
  }

  if (pane === 'register') {
    return (
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => setPane(null)} disabled={busy}>
          <Text style={styles.link}>กลับไปเข้าสู่ระบบ</Text>
        </Pressable>
        <Text style={styles.brand}>ลงทะเบียน</Text>
        <Text style={styles.lead}>ยืนยันช่องทางก่อน แล้วกรอกชื่อ ที่อยู่ และเอกสารในหน้าถัดไป</Text>
        <Text style={styles.hint}>สาขาเริ่มจาก hub ที่เปิดอยู่แล้ว ระบบเลือกสาขาสำนักงานใหญ่ไว้ก่อน และคุณเปลี่ยนได้</Text>
        <BranchSelect branches={branches} value={registerBranch} onChange={setRegisterBranch} />
        {!branchesReady ? <Text style={styles.hint}>{branchError || 'กำลังโหลดสาขา'}</Text> : null}
        {branchesReady && branches.length === 0 ? <Notice tone="warn" text={branchError || 'ยังไม่มีสาขาที่เปิดให้บริการ'} /> : null}
        <View style={styles.choices}>
          <Choice label="Google" selected={registerVia === 'google'} onPress={() => setRegisterVia('google')} />
          <Choice label="อีเมล" selected={registerVia === 'email'} onPress={() => setRegisterVia('email')} />
          <Choice label="เบอร์โทร" selected={registerVia === 'phone'} onPress={() => setRegisterVia('phone')} />
        </View>
        {registerVia === 'google' ? (
          <PrimaryButton
            label="ลงทะเบียนด้วย Google"
            onPress={() => {
              setPendingBranchId(registerBranch);
              void googleAuth('register');
            }}
            busy={busyAction === 'google'}
            disabled={busy}
          />
        ) : null}
        {registerVia === 'email' ? (
          <View style={styles.card}>
            <Field label="อีเมล" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
            <Field label="รหัสผ่าน" secureTextEntry value={password} onChangeText={setPassword} />
            <PrimaryButton label="ต่อไป กรอกข้อมูลสมัคร" onPress={() => void emailRegister()} busy={busyAction === 'email'} disabled={busy} />
          </View>
        ) : null}
        {registerVia === 'phone' ? (
          <View style={styles.card}>
            <Text style={styles.hint}>OTP ส่งครั้งนี้ครั้งเดียว จากนั้นใช้รหัสผ่านที่ตั้งเอง</Text>
            <Field label="เบอร์โทร" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="0812345678" />
            <PrimaryButton label="ส่งรหัส OTP" onPress={() => void sendCode()} busy={busyAction === 'phone'} disabled={busy} />
            <Field label="รหัส OTP" keyboardType="number-pad" value={code} onChangeText={setCode} />
            <Field label="รหัสผ่านที่ต้องการใช้ *" secureTextEntry value={password} onChangeText={setPassword} />
            <PrimaryButton label="ต่อไป กรอกข้อมูลสมัคร" onPress={() => void phoneRegister()} disabled={!sessionInfo || busy} busy={busyAction === 'phone'} />
          </View>
        ) : null}
        <PhoneRecaptcha ref={recaptcha} apiKey={getFirebaseConfig().apiKey} authDomain={getFirebaseConfig().authDomain} />
        <GoogleSignInWeb ref={google} />
      </ScrollView>
    );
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
      <Text style={styles.lead}>ซื้อขายของมือสองใกล้บ้านคุณ</Text>
      {bannerUrl && !bannerFailed ? (
        <View style={styles.banner}>
          <Image
            source={{ uri: bannerUrl }}
            style={styles.bannerImage}
            resizeMode="cover"
            onError={() => setBannerFailed(true)}
          />
          <View style={styles.adBadge}>
            <Text style={styles.adBadgeText}>โฆษณา</Text>
          </View>
        </View>
      ) : null}
      <View style={styles.actions}>
        <EntryButton
          label="เข้าสู่ระบบด้วย Google"
          icon="logo-google"
          tone="login"
          selected={pane === 'google'}
          busy={busyAction === 'google' && pane === 'google'}
          disabled={busy}
          onPress={() => {
            open('google');
            void googleAuth('login');
          }}
        />
        <EntryButton
          label="เข้าสู่ระบบด้วยอีเมล"
          icon="mail-outline"
          tone="login"
          selected={pane === 'email'}
          disabled={busy}
          onPress={() => open('email')}
        />
        <EntryButton
          label="เข้าสู่ระบบด้วยเบอร์โทร"
          icon="call-outline"
          tone="login"
          selected={pane === 'phone' || pane === 'forgot-phone'}
          disabled={busy}
          onPress={() => open('phone')}
        />
        <EntryButton
          label="ลงทะเบียน"
          icon="person-add-outline"
          tone="register"
          selected={false}
          disabled={busy}
          onPress={() => open('register')}
        />
      </View>
      {pane === 'email' ? (
        <View style={styles.card}>
          <Field label="อีเมล" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
          <Field label="รหัสผ่าน" secureTextEntry value={password} onChangeText={setPassword} />
          <PrimaryButton label="เข้าสู่ระบบ" onPress={() => void emailLogin()} busy={busyAction === 'email'} disabled={busy} />
          <Pressable onPress={() => void emailReset()} disabled={busy}>
            <Text style={styles.link}>ลืมรหัสผ่าน</Text>
          </Pressable>
        </View>
      ) : null}
      {pane === 'phone' ? (
        <View style={styles.card}>
          <Field label="เบอร์โทร" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="0812345678" />
          <Field label="รหัสผ่าน" secureTextEntry value={password} onChangeText={setPassword} />
          <PrimaryButton label="เข้าสู่ระบบ" onPress={() => void phoneLogin()} busy={busyAction === 'phone'} disabled={busy} />
          <Pressable onPress={() => open('forgot-phone')} disabled={busy}>
            <Text style={styles.link}>ลืมรหัสผ่าน ส่ง OTP</Text>
          </Pressable>
        </View>
      ) : null}
      {pane === 'forgot-phone' ? (
        <View style={styles.card}>
          <Text style={styles.hint}>OTP ใช้เฉพาะตอนลืมรหัสผ่าน</Text>
          <Field label="เบอร์โทร" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="0812345678" />
          <PrimaryButton label="ส่งรหัส OTP" onPress={() => void sendCode()} busy={busyAction === 'phone'} disabled={busy} />
          <Field label="รหัส OTP" keyboardType="number-pad" value={code} onChangeText={setCode} />
          <Field label="รหัสผ่านใหม่ *" secureTextEntry value={password} onChangeText={setPassword} />
          <PrimaryButton label="ตั้งรหัสผ่านใหม่" onPress={() => void phoneReset()} disabled={!sessionInfo || busy} busy={busyAction === 'phone'} />
          <Pressable onPress={() => open('phone')} disabled={busy}>
            <Text style={styles.link}>กลับไปใส่รหัสผ่าน</Text>
          </Pressable>
        </View>
      ) : null}
      <PhoneRecaptcha ref={recaptcha} apiKey={getFirebaseConfig().apiKey} authDomain={getFirebaseConfig().authDomain} />
      <GoogleSignInWeb ref={google} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: space.md, padding: space.lg, paddingTop: 64 },
  brand: { color: colors.greenDark, fontSize: 32, fontWeight: '800' },
  lead: { color: colors.muted, fontSize: 16, lineHeight: 24 },
  banner: { aspectRatio: 16 / 5, borderRadius: 14, overflow: 'hidden', width: '100%', backgroundColor: colors.line },
  bannerImage: { height: '100%', width: '100%' },
  adBadge: { backgroundColor: 'rgba(26,46,36,0.72)', borderRadius: 6, left: 8, paddingHorizontal: 6, paddingVertical: 2, position: 'absolute', top: 8 },
  adBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  actions: { gap: 10 },
  entry: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: space.md,
  },
  login: { backgroundColor: colors.card, borderColor: colors.green },
  loginOn: { backgroundColor: colors.green, borderColor: colors.greenDark },
  register: { backgroundColor: colors.warnSoft, borderColor: colors.warn },
  registerOn: { backgroundColor: colors.warn, borderColor: colors.warn },
  entryText: { fontSize: 16, fontWeight: '700' },
  off: { opacity: 0.45 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 12, padding: space.md },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  link: { color: colors.greenDark, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  nameError: { color: colors.danger, fontSize: 14, fontWeight: '700' },
});
