import React, { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ref, uploadBytes } from 'firebase/storage';
import QRCode from 'react-native-qrcode-svg';
import { SLIP_IMAGE_MAX_BYTES, embedQrAmount } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions, requireDb, storage } from '../firebase/client';
import { baht } from '../lib/catalog';
import { blobToBase64, compressImageToLimit } from '../lib/images';
import { useBusinessRules } from '../lib/businessRules';
import { formatRemaining, mockSlipPayload, readOrder, type OrderView } from '../lib/orders';
import { colors, space } from '../theme';

type CheckoutParams = { Checkout: { orderId: string } };
type QrSvg = { toDataURL?: (callback: (data: string) => void) => void };

export function CheckoutScreen() {
  const route = useRoute<RouteProp<CheckoutParams, 'Checkout'>>();
  const navigation = useNavigation<NativeStackNavigationProp<CheckoutParams>>();
  const { user } = useAuth();
  const rules = useBusinessRules();
  const qrRef = useRef<QrSvg | null>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [phase, setPhase] = useState<'idle' | 'checking' | 'paid' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'slip' | 'mock' | 'cancel' | 'save' | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    return onSnapshot(doc(requireDb(), 'orders', route.params.orderId), (snap) => {
      if (!snap.exists()) {
        setOrder(null);
        setMissing(true);
        return;
      }
      const next = readOrder(snap.id, snap.data());
      setOrder(next);
      setMissing(!next);
      if (next?.status === 'PAID') setPhase('paid');
    }, () => setMissing(true));
  }, [route.params.orderId]);

  const remaining = order?.reservedUntilMs === null || order?.reservedUntilMs === undefined
    ? 0
    : order.reservedUntilMs - now;
  const expired = order?.status === 'RESERVED' && remaining <= 0;
  const payable = order?.status === 'RESERVED' && !expired && order.buyerId === user?.uid;
  const qrPayload = order?.qrPayload || fallbackQr(rules.kshop.rawQrPayload, order?.totalBuyerPay ?? null);

  async function verify(image: string, slipStoragePath: string | null) {
    if (!functions || !order) return;
    setBusy(slipStoragePath ? 'slip' : 'mock');
    setPhase('checking');
    setMessage('กำลังตรวจสอบสลิป…');
    try {
      const call = httpsCallable(functions, 'verifyOrderSlip');
      await call({ orderId: order.id, slipImageBase64: image, slipStoragePath });
      setPhase('paid');
      setMessage('ชำระเงินแล้ว รอผู้ขายเตรียมของ');
    } catch (error) {
      setPhase('error');
      setMessage(callableMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function attachSlip() {
    if (!storage || !order || !payable) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', 'เปิดสิทธิ์คลังภาพก่อนแนบสลิป');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (picked.canceled || !picked.assets[0]) return;
    setBusy('slip');
    setMessage('กำลังอัปโหลดสลิป…');
    try {
      const compressed = await compressImageToLimit(picked.assets[0].uri, SLIP_IMAGE_MAX_BYTES);
      const path = `order_slips/${order.id}/${Date.now()}.jpg`;
      await uploadBytes(ref(storage, path), compressed.blob, { contentType: 'image/jpeg' });
      const base64 = await blobToBase64(compressed.blob);
      await verify(base64, path);
    } catch (error) {
      setPhase('error');
      setMessage(callableMessage(error));
      setBusy(null);
    }
  }

  async function saveQr() {
    if (!order || !qrPayload) return;
    const svg = qrRef.current;
    if (!svg?.toDataURL) {
      Alert.alert('บันทึกไม่ได้', 'ยังสร้างรูป QR ไม่สำเร็จ');
      return;
    }
    setBusy('save');
    try {
      const raw = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('สร้างรูป QR ไม่สำเร็จ')), 5000);
        svg.toDataURL?.((value) => {
          clearTimeout(timer);
          resolve(value);
        });
      });
      const marker = 'base64,';
      const index = raw.indexOf(marker);
      const base64 = index >= 0 ? raw.slice(index + marker.length) : raw;
      const file = new File(Paths.cache, `local2hand-qr-${order.id}.png`);
      if (file.exists) file.delete();
      file.create();
      await file.write(base64, { encoding: 'base64' });
      const permission = await requestPermissionsAsync(true, ['photo']);
      if (!permission.granted) {
        Alert.alert('ไม่ได้รับอนุญาต', 'เปิดสิทธิ์บันทึกรูปก่อน');
        return;
      }
      await Asset.create(file.uri);
      Alert.alert('บันทึกแล้ว', 'เก็บรูป QR ไว้ในคลังภาพแล้ว');
    } catch (error) {
      Alert.alert('บันทึกไม่ได้', callableMessage(error));
    } finally {
      setBusy(null);
    }
  }

  async function cancel() {
    if (!functions || !order) return;
    setBusy('cancel');
    try {
      const call = httpsCallable(functions, 'cancelReservedOrder');
      await call({ orderId: order.id });
      navigation.popToTop();
      navigation.getParent()?.navigate('Feed');
    } catch (error) {
      Alert.alert('ยกเลิกไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusy(null);
    }
  }

  if (missing || !order) {
    return <View style={styles.page}><Text style={styles.muted}>ไม่พบออเดอร์</Text></View>;
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.kicker}>{order.productTitle}</Text>
      {order.status === 'PAID' || phase === 'paid' ? (
        <Notice tone="ok" text={message || 'ชำระเงินแล้ว รอผู้ขายเตรียมของ'} />
      ) : null}
      {order.status === 'RESERVED' ? (
        <View style={styles.timerBox}>
          <Text style={styles.timerLabel}>{expired ? 'หมดเวลาจอง' : 'เวลาที่เหลือในการโอน'}</Text>
          <Text style={styles.timer}>{expired ? 'หมดอายุ' : formatRemaining(remaining)}</Text>
          {expired ? <Notice tone="danger" text="หมดเวลาจองแล้ว สินค้าถูกปลดล็อก" /> : null}
        </View>
      ) : null}
      {order.status === 'EXPIRED' ? <Notice tone="danger" text="ออเดอร์หมดอายุแล้ว" /> : null}
      {order.status === 'CANCELLED' ? <Notice tone="warn" text="ยกเลิกการจองแล้ว" /> : null}
      <Text style={styles.payLabel}>ยอดที่ต้องโอน</Text>
      <Text style={styles.pay}>{baht(order.totalBuyerPay)}</Text>
      {qrPayload && order.status === 'RESERVED' && !expired ? (
        <View style={styles.qrCard}>
          <QRCode
            value={qrPayload}
            size={220}
            color={colors.ink}
            backgroundColor="#FFFFFF"
            getRef={(node) => {
              qrRef.current = node as QrSvg | null;
            }}
          />
          <Text style={styles.muted}>QR รับเงินร้าน Local2Hand มียอดเงินฝังอยู่แล้ว</Text>
          <QuietButton label="บันทึกรูป QR" onPress={() => void saveQr()} busy={busy === 'save'} />
        </View>
      ) : null}
      {!qrPayload && payable ? (
        <Notice
          tone="warn"
          text="แอดมินยังไม่ได้ใส่ K SHOP Raw QR Payload โอนยอดด้านบนเข้าบัญชีร้าน Local2Hand แล้วแนบสลิป"
        />
      ) : null}
      {phase === 'checking' ? <Notice tone="warn" text={message || 'กำลังตรวจสอบสลิป…'} /> : null}
      {phase === 'error' && message ? <Notice tone="danger" text={message} /> : null}
      {payable ? (
        <>
          <PrimaryButton label="แนบสลิปการโอนเงิน" onPress={() => void attachSlip()} busy={busy === 'slip'} />
          {order.slipMockEnabled ? (
            <QuietButton
              label="ทดสอบด้วยสลิปจำลอง"
              onPress={() => void verify(mockSlipPayload({
                amount: order.totalBuyerPay,
                createdAtMs: order.createdAtMs,
                merchantRef: rules.kshop.merchantRef,
                storeName: rules.kshop.storeName,
              }), null)}
              busy={busy === 'mock'}
            />
          ) : null}
          <QuietButton label="ยกเลิกการจอง" onPress={() => void cancel()} busy={busy === 'cancel'} />
        </>
      ) : null}
    </ScrollView>
  );
}

function fallbackQr(rawPayload: string, amount: number | null): string | null {
  if (!rawPayload.trim() || amount === null) return null;
  try {
    return embedQrAmount(rawPayload, amount);
  } catch {
    return null;
  }
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 48 },
  kicker: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  timerBox: { backgroundColor: colors.card, borderRadius: 16, gap: 4, padding: space.md },
  timerLabel: { color: colors.muted, fontSize: 14 },
  timer: { color: colors.ink, fontSize: 36, fontWeight: '800' },
  payLabel: { color: colors.muted, fontSize: 14 },
  pay: { color: colors.greenDark, fontSize: 40, fontWeight: '800' },
  qrCard: { alignItems: 'center', backgroundColor: colors.card, borderRadius: 16, gap: 12, padding: space.md },
  muted: { color: colors.muted, textAlign: 'center' },
});
