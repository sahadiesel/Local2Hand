import React, { useState } from 'react';
import { ActivityIndicator, Alert, Image, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { doc, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { STANDARD_IMAGE_MAX_BYTES, emptyVerificationDocs, type VerificationDocs, type VerificationStatus } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { requireDb, storage } from '../firebase/client';
import { compressImageToLimit } from '../lib/images';
import { colors } from '../theme';
import { PrimaryButton } from './ui';

const SLOTS: { key: keyof VerificationDocs; file: string; label: string }[] = [
  { key: 'nationalId', file: 'national-id.jpg', label: 'บัตรประชาชน' },
  { key: 'driverLicense', file: 'driver-license.jpg', label: 'ใบขับขี่' },
];

export function verificationLabel(status: VerificationStatus | null | undefined): string {
  if (status === 'PENDING') return 'รออนุมัติ';
  if (status === 'APPROVED') return 'อนุมัติ';
  if (status === 'REJECTED') return 'ไม่อนุมัติ';
  if (status === 'SUSPENDED') return 'ระงับบัญชี';
  return 'ยังไม่ส่งเอกสาร';
}

function DocPreview({ uri }: { uri: string }) {
  const [width, setWidth] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const usable = uri.startsWith('https://');
  return (
    <View
      style={styles.frame}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {usable && width > 0 ? (
        <Image
          source={{ uri }}
          style={{ width, height: 180 }}
          resizeMode="cover"
          onLoadStart={() => setPhase('loading')}
          onLoad={() => setPhase('ready')}
          onError={() => setPhase('error')}
        />
      ) : null}
      {phase === 'loading' && usable ? (
        <View style={styles.overlay}>
          <ActivityIndicator color={colors.green} />
          <Text style={styles.overlayText}>กำลังโหลดรูป</Text>
        </View>
      ) : null}
      {!usable || phase === 'error' ? (
        <View style={styles.overlay}>
          <Text style={styles.overlayText}>
            {usable ? 'เปิดรูปไม่สำเร็จ ลองกดเปลี่ยนรูปอีกครั้ง' : 'ลิงก์รูปไม่ถูกต้อง'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function KycSection() {
  const { user, profile, privateProfile, refresh } = useAuth();
  const [busyKey, setBusyKey] = useState<keyof VerificationDocs | null>(null);
  const docs = privateProfile?.verificationDocs ?? emptyVerificationDocs();
  const status = profile?.verificationStatus ?? null;

  async function upload(slot: (typeof SLOTS)[number]) {
    if (!user || !storage) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', 'เปิดสิทธิ์คลังภาพเพื่ออัปโหลดเอกสาร');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (picked.canceled || !picked.assets[0]) return;
    setBusyKey(slot.key);
    try {
      const compressed = await compressImageToLimit(picked.assets[0].uri, STANDARD_IMAGE_MAX_BYTES);
      const file = ref(storage, `kyc_docs/${user.uid}/${slot.file}`);
      await uploadBytes(file, compressed.blob, { contentType: 'image/jpeg' });
      const url = await getDownloadURL(file);
      if (!url.startsWith('https://')) throw new Error('ได้ลิงก์รูปที่ไม่ใช่ https');
      const verificationDocs: VerificationDocs = { ...docs, [slot.key]: url };
      await setDoc(doc(requireDb(), 'users', user.uid, 'private', 'profile'), {
        verificationDocs,
        rejectionReason: privateProfile?.rejectionReason ?? null,
        activeDriverIds: privateProfile?.activeDriverIds ?? [],
      }, { merge: true });
      if (status !== 'APPROVED' && status !== 'SUSPENDED') {
        await setDoc(doc(requireDb(), 'users', user.uid), { verificationStatus: 'PENDING' }, { merge: true });
      }
      await refresh();
      const kept = status === 'APPROVED' || status === 'SUSPENDED';
      Alert.alert('ส่งเอกสารแล้ว', kept ? 'บันทึกรูปแล้ว' : 'สถานะเปลี่ยนเป็นรอตรวจสอบ');
    } catch (error) {
      Alert.alert('อัปโหลดไม่สำเร็จ', error instanceof Error ? error.message : 'ลองอีกครั้ง');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <View style={styles.box}>
      <Text style={styles.heading}>ยืนยันตัวตน</Text>
      <Text style={styles.status}>สถานะ: {verificationLabel(status)}</Text>
      {status === 'REJECTED' && privateProfile?.rejectionReason ? (
        <Text style={styles.reason}>เหตุผล: {privateProfile.rejectionReason}</Text>
      ) : null}
      {status === 'SUSPENDED' ? (
        <Text style={styles.reason}>บัญชีถูกระงับ ติดต่อแอดมินหากต้องการให้เปิดใช้ใหม่</Text>
      ) : null}
      {SLOTS.map((slot) => (
        <View key={slot.key} style={styles.slot}>
          <Text style={styles.label}>{slot.label}</Text>
          {docs[slot.key] ? <DocPreview uri={docs[slot.key] ?? ''} /> : null}
          <PrimaryButton
            label={docs[slot.key] ? 'เปลี่ยนรูป' : 'อัปโหลด'}
            onPress={() => upload(slot)}
            busy={busyKey === slot.key}
            disabled={busyKey !== null && busyKey !== slot.key}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 16, gap: 10, padding: 14 },
  heading: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  status: { color: colors.greenDark, fontWeight: '700' },
  reason: { color: colors.danger, lineHeight: 20 },
  slot: { gap: 8 },
  label: { color: colors.ink, fontWeight: '600' },
  frame: {
    backgroundColor: '#E7EEE9',
    borderRadius: 12,
    height: 180,
    overflow: 'hidden',
    width: '100%',
  },
  overlay: {
    alignItems: 'center',
    backgroundColor: '#E7EEE9',
    gap: 8,
    height: 180,
    justifyContent: 'center',
    left: 0,
    paddingHorizontal: 16,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  overlayText: { color: colors.ink, textAlign: 'center' },
});
