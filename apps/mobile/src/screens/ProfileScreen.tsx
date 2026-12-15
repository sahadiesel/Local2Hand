import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { doc, setDoc } from 'firebase/firestore';
import { displayNameIssueText, inspectDisplayName, mergeSelfServiceRoles } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { KycSection } from '../components/KycSection';
import { Field, PrimaryButton } from '../components/ui';
import { requireDb } from '../firebase/client';
import { colors, space } from '../theme';
import type { ProfileStackParamList } from '../navigation/types';

export function ProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ProfileStackParamList>>();
  const { user, profile, refresh, signOut } = useAuth();
  const [name, setName] = useState(profile?.displayName ?? '');
  const [buyer, setBuyer] = useState(profile?.roles.includes('buyer') ?? true);
  const [seller, setSeller] = useState(profile?.roles.includes('seller') ?? false);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState('');

  useEffect(() => {
    setName(profile?.displayName ?? '');
    setBuyer(profile?.roles.includes('buyer') ?? true);
    setSeller(profile?.roles.includes('seller') ?? false);
  }, [profile]);

  async function save() {
    if (!user || !profile) return;
    const roles = mergeSelfServiceRoles(profile.roles, buyer, seller);
    const nameIssue = inspectDisplayName(name);
    if (nameIssue) {
      setNameError(displayNameIssueText(nameIssue));
      return;
    }
    if (roles.length === 0) {
      Alert.alert('ข้อมูลไม่ครบ', 'เลือกอย่างน้อยหนึ่งบทบาท');
      return;
    }
    setNameError('');
    setBusy(true);
    try {
      await setDoc(doc(requireDb(), 'users', user.uid), {
        displayName: name.trim(),
        avatarUrl: profile.avatarUrl,
        roles,
        rating: profile.rating,
        verificationStatus: profile.verificationStatus ?? null,
        verificationReviewedAt: profile.verificationReviewedAt ?? null,
        verificationHistory: Array.isArray(profile.verificationHistory) ? profile.verificationHistory : [],
        assignedBranchId: profile.assignedBranchId ?? null,
        branchId: profile.branchId ?? null,
        createdAt: profile.createdAt,
      });
      await refresh();
      Alert.alert('บันทึกแล้ว', 'อัปเดตโปรไฟล์สาธารณะแล้ว');
    } catch (error) {
      Alert.alert('บันทึกไม่สำเร็จ', error instanceof Error ? error.message : 'ลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {!(profile?.displayName ?? '').trim() ? (
        <Text style={styles.nameError}>กรอกชื่อที่แสดงผลก่อนลงขายหรือส่งคำถาม</Text>
      ) : null}
      <Field
        label="ชื่อที่แสดงผล *"
        value={name}
        onChangeText={(value) => {
          setName(value);
          setNameError('');
        }}
        placeholder="กรอกชื่อที่ต้องการแสดงในแอป (จำเป็น)"
      />
      {nameError ? <Text style={styles.nameError}>{nameError}</Text> : null}
      <View style={styles.switchRow}>
        <Text style={styles.label}>ผู้ซื้อ</Text>
        <Switch value={buyer} onValueChange={setBuyer} />
      </View>
      <View style={styles.switchRow}>
        <Text style={styles.label}>ผู้ขาย</Text>
        <Switch value={seller} onValueChange={setSeller} />
      </View>
      <PrimaryButton label="บันทึกโปรไฟล์สาธารณะ" onPress={save} busy={busy} />
      <PrimaryButton label="ติดต่อ Local2Hand" onPress={() => navigation.navigate('Support', {})} />
      <KycSection />
      <PrimaryButton label="ข้อมูลส่วนตัวและจุดรับของ" onPress={() => navigation.navigate('PrivateProfile')} />
      <Pressable onPress={signOut}><Text style={styles.signOut}>ออกจากระบบ</Text></Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  switchRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: colors.ink, fontSize: 16 },
  nameError: { color: colors.danger, fontSize: 14, fontWeight: '700' },
  signOut: { color: colors.danger, fontSize: 16, fontWeight: '700', paddingVertical: 12 },
});
