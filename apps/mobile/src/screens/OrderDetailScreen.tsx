import React, { useEffect, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRoute, type RouteProp } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { CLAIM_EVIDENCE_MAX, claimWindowIsOpen } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { OrderPapers } from '../components/OrderPapers';
import { SellerEarnings } from '../components/SellerEarnings';
import { Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions, requireDb, storage } from '../firebase/client';
import { compressImageToLimit, STANDARD_IMAGE_MAX_BYTES } from '../lib/images';
import { useBusinessRules } from '../lib/businessRules';
import { ORDER_STATUS_LABEL, readOrder, type OrderView } from '../lib/orders';
import type { OrdersStackParamList } from '../navigation/types';
import { colors, space } from '../theme';

type Proof = { uri: string; blob: Blob };

function claimLeftLabel(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours} ชม. ${String(minutes).padStart(2, '0')} นาที ${String(seconds).padStart(2, '0')} วินาที`;
}

function resolutionText(order: OrderView): string | null {
  const claim = order.claim;
  if (claim.status === 'OPEN') return 'กำลังตรวจสอบเคลม เงินผู้ขายถูกระงับไว้';
  if (claim.status === 'RESOLVED_REJECTED') return 'แอดมินยกคำร้อง เงินผู้ขายกลับสู่รอบรับเงิน';
  if (claim.status === 'RESOLVED_DISCOUNT') return 'ตกลงลดราคาโดยไม่คืนสินค้า';
  if (claim.status === 'RESOLVED_RETURN') return 'ตกลงคืนสินค้าและคืนเงิน';
  return null;
}

export function OrderDetailScreen() {
  const route = useRoute<RouteProp<OrdersStackParamList, 'OrderDetail'>>();
  const { user } = useAuth();
  const rules = useBusinessRules();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [now, setNow] = useState(Date.now());
  const [reason, setReason] = useState('');
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const database = requireDb();
    return onSnapshot(doc(database, 'orders', route.params.orderId), (snap) => {
      setOrder(snap.exists() ? readOrder(snap.id, snap.data()) : null);
    }, (cause) => setError(callableMessage(cause)));
  }, [route.params.orderId]);

  const isBuyer = Boolean(user && order && order.buyerId === user.uid);
  const isSeller = Boolean(user && order && order.sellerId === user.uid);
  const windowOpen = Boolean(order && claimWindowIsOpen(order.claimDeadlineAt, now));
  const canClaim = Boolean(isBuyer && order && order.status === 'DELIVERED' && order.claim.status === 'NONE' && windowOpen);
  const claimLeft = order?.claimDeadlineAt ? Date.parse(order.claimDeadlineAt) - now : 0;
  const result = order ? resolutionText(order) : null;

  async function addProof(camera: boolean) {
    if (proofs.length >= CLAIM_EVIDENCE_MAX) {
      Alert.alert('รูปครบแล้ว', 'ใช้ได้ไม่เกิน 3 รูป');
      return;
    }
    const permission = camera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', camera ? 'เปิดสิทธิ์กล้องก่อนถ่ายรูป' : 'เปิดสิทธิ์คลังภาพก่อนเลือกรูป');
      return;
    }
    const picked = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (picked.canceled || !picked.assets[0]) return;
    try {
      const compressed = await compressImageToLimit(picked.assets[0].uri, STANDARD_IMAGE_MAX_BYTES);
      setProofs((current) => [...current, compressed].slice(0, CLAIM_EVIDENCE_MAX));
    } catch (cause) {
      Alert.alert('ย่อรูปไม่สำเร็จ', cause instanceof Error ? cause.message : 'ลองเลือกรูปอื่น');
    }
  }

  async function submitClaim() {
    if (!functions || !order || !canClaim) return;
    if (proofs.length < 1) {
      Alert.alert('ต้องมีรูปหลักฐาน', 'อัปโหลดรูป 1–3 รูป และแต่ละรูปต้องไม่เกิน 500 KB');
      return;
    }
    if (reason.trim().length < 5) {
      Alert.alert('ระบุเหตุผล', 'บอกเหตุผลอย่างน้อย 5 ตัวอักษร และไม่ใส่เบอร์โทรหรือไลน์');
      return;
    }
    if (!storage) {
      setError('ยังไม่ได้ตั้งค่า Firebase');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const evidenceImageUrls: string[] = [];
      for (let index = 0; index < proofs.length; index += 1) {
        const proof = proofs[index];
        if (!proof) continue;
        const file = ref(storage, `claim_evidence/${order.id}/${Date.now()}-${index}.jpg`);
        await uploadBytes(file, proof.blob, { contentType: 'image/jpeg' });
        evidenceImageUrls.push(await getDownloadURL(file));
      }
      const call = httpsCallable(functions, 'openOrderClaim');
      await call({ orderId: order.id, reason: reason.trim(), evidenceImageUrls });
      setProofs([]);
      setReason('');
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!order) {
    return (
      <ScrollView contentContainerStyle={styles.page}>
        {error ? <Notice tone="danger" text={error} /> : <Text style={styles.muted}>กำลังโหลดประวัติ</Text>}
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{order.productTitle}</Text>
      <Text style={styles.meta}>{ORDER_STATUS_LABEL[order.status] ?? order.status}</Text>
      {error ? <Notice tone="danger" text={error} /> : null}
      {isBuyer ? (
        <Notice
          tone="warn"
          text={`แจ้งเคลมสินค้าได้ภายใน ${rules.claimWindowHours} ชั่วโมงหลังรับสินค้า`}
        />
      ) : null}
      {canClaim ? <Text style={styles.countdown}>เหลือเวลา {claimLeftLabel(claimLeft)}</Text> : null}
      {isBuyer && order.status === 'DELIVERED' && order.claim.status === 'NONE' && !windowOpen ? (
        <Text style={styles.meta}>หมดเวลาแจ้งเคลมแล้ว</Text>
      ) : null}
      {result ? <Notice tone={order.claim.status === 'OPEN' ? 'warn' : 'ok'} text={result} /> : null}
      {order.claim.reason ? <Text style={styles.meta}>เหตุผล: {order.claim.reason}</Text> : null}
      {order.claim.adminNote ? <Text style={styles.meta}>บันทึกแอดมิน: {order.claim.adminNote}</Text> : null}
      {order.claim.evidenceImageUrls.map((url) => (
        <Image key={url} source={{ uri: url }} style={styles.photo} />
      ))}
      {canClaim ? (
        <View style={styles.form}>
          <Text style={styles.section}>แจ้งเคลมสินค้า</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="เหตุผลที่สินค้าไม่ตรงปก"
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
          <Text style={styles.meta}>รูปหลักฐาน {proofs.length}/3 บีบอัดไม่เกิน 500 KB</Text>
          <View style={styles.row}>
            <QuietButton label="ถ่ายรูป" onPress={() => void addProof(true)} />
            <QuietButton label="เลือกรูป" onPress={() => void addProof(false)} />
          </View>
          <PrimaryButton label="แจ้งเคลมสินค้า" onPress={() => void submitClaim()} busy={busy} />
        </View>
      ) : null}
      {isSeller ? <SellerEarnings order={order} rules={rules} /> : null}
      {user ? <OrderPapers order={order} uid={user.uid} isBuyer={isBuyer} isSeller={isSeller} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  section: { color: colors.ink, fontSize: 18, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  muted: { color: colors.muted },
  countdown: { color: colors.warn, fontSize: 16, fontWeight: '800' },
  photo: { borderRadius: 12, height: 180, width: '100%' },
  form: { gap: 8 },
  row: { flexDirection: 'row', gap: 8 },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    minHeight: 72,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
});
