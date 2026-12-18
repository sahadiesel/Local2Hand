import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { httpsCallable } from 'firebase/functions';
import { decisionReason, memberAccess } from '@local2hand/shared';
import { getAuthIntent, setLoginNotice, useAuth } from '../auth/AuthContext';
import { RegistrationForm } from '../components/RegistrationForm';
import { Field, Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions } from '../firebase/client';
import { colors, space } from '../theme';

function newTicketId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let index = 0; index < 20; index += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)] ?? 'a';
  return id;
}

export function MembershipGate() {
  const { user, profile, privateProfile, signOut } = useAuth();
  const [ticket, setTicket] = useState('ขอให้เปิดบัญชีที่ถูกระงับอีกครั้ง');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const access = memberAccess(profile);

  useEffect(() => {
    if (profile || getAuthIntent() !== 'login') return;
    setLoginNotice('ยังไม่ได้เป็นสมาชิก กรุณากดลงทะเบียน');
    void signOut();
  }, [profile, signOut]);

  if (!profile && getAuthIntent() === 'login') {
    return (
      <View style={styles.splash}>
        <ActivityIndicator color={colors.green} size="large" />
      </View>
    );
  }

  const waiting = profile?.verificationStatus === 'PENDING';
  const rejected = profile?.verificationStatus === 'REJECTED';
  const suspended = profile?.verificationStatus === 'SUSPENDED';
  const reason = decisionReason(privateProfile?.rejectionReason, profile?.verificationHistory);

  async function sendTicket() {
    if (!functions || !user) return;
    const message = ticket.trim();
    if (message.length < 5) {
      Alert.alert('ข้อความสั้นไป', 'บอกเหตุผลที่ขอให้เปิดบัญชีอย่างน้อย 5 ตัวอักษร');
      return;
    }
    setBusy(true);
    try {
      const call = httpsCallable(functions, 'createSupportTicket');
      await call({
        ticketId: newTicketId(),
        category: 'GENERAL',
        orderId: null,
        subject: 'ขอเปิดบัญชีที่ถูกระงับ',
        message,
        attachmentUrls: [],
      });
      setSent(true);
      Alert.alert('ส่งเรื่องแล้ว', 'แอดมินจะเห็นคำขอในข้อความติดต่อจากลูกค้า');
    } catch (error) {
      Alert.alert('ส่งเรื่องไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Text style={styles.brand}>Local2Hand</Text>
      {!profile ? <Notice tone="warn" text="กรอกข้อมูลให้ครบแล้วส่งคำขอ ระบบจะไม่บันทึกถ้าข้อมูลจำเป็นยังไม่ครบ" /> : null}
      {waiting ? (
        <View style={styles.waitCard}>
          <Text style={styles.waitTitle}>รออนุมัติ</Text>
          <Text style={styles.lead}>คำขออยู่ระหว่างการตรวจสอบ แก้ข้อมูลหรือแนบเอกสารใหม่ได้ แล้วกดส่งให้ตรวจอีกครั้ง</Text>
        </View>
      ) : null}
      {rejected ? (
        <View style={styles.rejectCard}>
          <Text style={styles.rejectTitle}>ไม่อนุมัติ</Text>
          <Text style={styles.reasonLabel}>เหตุผลจากแอดมิน</Text>
          <Text style={styles.reason}>{reason || 'แอดมินไม่ได้ระบุเหตุผล'}</Text>
          <Text style={styles.lead}>แก้ข้อมูลหรือแนบเอกสารใหม่ตามเหตุผลนี้ แล้วส่งให้ตรวจอีกครั้ง</Text>
        </View>
      ) : null}
      {suspended ? (
        <View style={styles.rejectCard}>
          <Text style={styles.rejectTitle}>บัญชีถูกระงับ</Text>
          <Text style={styles.reasonLabel}>เหตุผลจากแอดมิน</Text>
          <Text style={styles.reason}>{reason || 'แอดมินไม่ได้ระบุเหตุผล'}</Text>
        </View>
      ) : null}
      {!suspended ? <RegistrationForm onSaved={() => undefined} /> : null}
      {suspended ? (
        <View style={styles.card}>
          <Text style={styles.lead}>ส่งเรื่องถึงแอดมินเพื่อขอให้เปิดอนุมัติอีกครั้ง</Text>
          <Field label="ข้อความ" value={ticket} onChangeText={setTicket} multiline style={styles.multiline} />
          <PrimaryButton label={sent ? 'ส่งเรื่องแล้ว' : 'ส่งเรื่องขอเปิดบัญชี'} onPress={() => void sendTicket()} busy={busy} disabled={sent} />
        </View>
      ) : null}
      {access !== 'app' ? <QuietButton label="ออกจากระบบ" onPress={() => void signOut()} disabled={busy} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  splash: { alignItems: 'center', backgroundColor: colors.bg, flex: 1, justifyContent: 'center' },
  page: { backgroundColor: colors.bg, flexGrow: 1, gap: space.md, padding: space.lg, paddingTop: 64 },
  brand: { color: colors.greenDark, fontSize: 32, fontWeight: '800' },
  waitCard: { backgroundColor: colors.warnSoft, borderRadius: 16, gap: 8, padding: space.md },
  waitTitle: { color: colors.warn, fontSize: 22, fontWeight: '800' },
  rejectCard: { backgroundColor: colors.dangerSoft, borderRadius: 16, gap: 8, padding: space.md },
  rejectTitle: { color: colors.danger, fontSize: 22, fontWeight: '800' },
  reasonLabel: { color: colors.danger, fontWeight: '700' },
  reason: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  lead: { color: colors.ink, lineHeight: 22 },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 12, padding: space.md },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
});
