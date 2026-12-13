import React, { useEffect, useState } from 'react';
import { Alert, Image, Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  DROPOFF_PROOF_MAX,
  DROPOFF_PROOF_MIN,
  PICKUP_PROOF_MAX,
  PICKUP_PROOF_MIN,
  STANDARD_IMAGE_MAX_BYTES,
  readPrivateProfile,
} from '@local2hand/shared';
import { Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions, requireDb, storage } from '../firebase/client';
import { compressImageToLimit } from '../lib/images';
import type { DriverStackParamList } from '../navigation/types';
import { colors, space } from '../theme';

type StopRoute = RouteProp<DriverStackParamList, 'DriverStop'>;

interface Proof {
  uri: string;
  blob: Blob;
}

interface StopDetail {
  tripStatus: string;
  orderId: string;
  kind: 'PICKUP' | 'DROPOFF';
  status: string;
  userId: string;
  imagesPurgedAt: string | null;
}

function readStop(data: Record<string, unknown>, sequence: number): StopDetail | null {
  if (!Array.isArray(data.stops)) return null;
  const raw = data.stops.find((item, index) => {
    if (!item || typeof item !== 'object') return false;
    const stop = item as { sequence?: unknown };
    return (typeof stop.sequence === 'number' ? stop.sequence : index) === sequence;
  });
  if (!raw || typeof raw !== 'object') return null;
  const stop = raw as Record<string, unknown>;
  if ((stop.kind !== 'PICKUP' && stop.kind !== 'DROPOFF') || typeof stop.orderId !== 'string' || typeof stop.userId !== 'string') {
    return null;
  }
  return {
    tripStatus: typeof data.status === 'string' ? data.status : '',
    orderId: stop.orderId,
    kind: stop.kind,
    status: typeof stop.status === 'string' ? stop.status : 'PENDING',
    userId: stop.userId,
    imagesPurgedAt: typeof data.imagesPurgedAt === 'string' ? data.imagesPurgedAt : null,
  };
}

export function DriverStopDetailScreen() {
  const navigation = useNavigation();
  const route = useRoute<StopRoute>();
  const { tripId, sequence } = route.params;
  const [stop, setStop] = useState<StopDetail | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [reason, setReason] = useState('');
  const [otp, setOtp] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [purged, setPurged] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(doc(requireDb(), 'delivery_trips', tripId), (snap) => {
      if (!snap.exists()) {
        setStop(null);
        return;
      }
      setStop(readStop(snap.data(), sequence));
    }, (cause) => setError(callableMessage(cause)));
    return () => unsub();
  }, [sequence, tripId]);

  const orderId = stop?.orderId ?? '';
  const userId = stop?.userId ?? '';

  useEffect(() => {
    if (!orderId || !userId) return undefined;
    const database = requireDb();
    const unsubOrder = onSnapshot(doc(database, 'orders', orderId), (snap) => {
      const data = snap.data() ?? {};
      const listed = Array.isArray(data.productPhotoUrls)
        ? data.productPhotoUrls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
        : [];
      const cover = typeof data.productPhotoUrl === 'string' && data.productPhotoUrl.startsWith('https://') ? [data.productPhotoUrl] : [];
      setPhotos(listed.length > 0 ? listed : cover);
      setPurged(typeof data.imagesPurgedAt === 'string');
    });
    const unsubProfile = onSnapshot(doc(database, 'users', userId, 'private', 'profile'), (snap) => {
      const profile = readPrivateProfile(snap.data() ?? {});
      setName(profile.fullName);
      setPhone(profile.phone);
      setAddress(profile.exactAddress);
      setPin(profile.location);
    }, (cause) => setError(callableMessage(cause)));
    return () => {
      unsubOrder();
      unsubProfile();
    };
  }, [orderId, userId]);

  const pickup = stop?.kind === 'PICKUP';
  const maxProofs = pickup ? PICKUP_PROOF_MAX : DROPOFF_PROOF_MAX;
  const minProofs = pickup ? PICKUP_PROOF_MIN : DROPOFF_PROOF_MIN;
  const open = stop?.tripStatus === 'IN_PROGRESS' && stop.status === 'PENDING';

  async function addProof(camera: boolean) {
    if (proofs.length >= maxProofs) {
      Alert.alert('รูปครบแล้ว', `ใช้ได้ไม่เกิน ${maxProofs} รูป`);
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
      setProofs((current) => [...current, compressed].slice(0, maxProofs));
    } catch (cause) {
      Alert.alert('ย่อรูปไม่สำเร็จ', cause instanceof Error ? cause.message : 'ลองเลือกรูปอื่น');
    }
  }

  async function uploadProofs(orderId: string, kind: 'pickup' | 'dropoff'): Promise<string[]> {
    if (!storage) throw new Error('ยังไม่ได้ตั้งค่า Firebase');
    const urls: string[] = [];
    for (let index = 0; index < proofs.length; index += 1) {
      const proof = proofs[index];
      if (!proof) continue;
      const file = ref(storage, `trip_proofs/${tripId}/${orderId}/${kind}/${Date.now()}-${index}.jpg`);
      await uploadBytes(file, proof.blob, { contentType: 'image/jpeg' });
      urls.push(await getDownloadURL(file));
    }
    return urls;
  }

  async function submit(action: 'pickup' | 'reject' | 'dropoff') {
    if (!functions || !stop) return;
    if (proofs.length < minProofs || proofs.length > maxProofs) {
      Alert.alert('รูปไม่ครบ', `ใช้รูป ${minProofs} ถึง ${maxProofs} รูป และแต่ละรูปต้องไม่เกิน 500 KB`);
      return;
    }
    if (action === 'reject' && reason.trim().length < 5) {
      Alert.alert('ระบุเหตุผล', 'บอกเหตุผลที่ของไม่ตรงปกอย่างน้อย 5 ตัวอักษร');
      return;
    }
    if (action === 'dropoff' && !/^\d{4}$/.test(otp.trim())) {
      Alert.alert('รหัสไม่ครบ', 'กรอกรหัสยืนยัน 4 หลักจากผู้ซื้อ');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const kind = action === 'dropoff' ? 'dropoff' : 'pickup';
      const proofImageUrls = await uploadProofs(stop.orderId, kind);
      if (action === 'pickup') {
        const call = httpsCallable(functions, 'confirmPickup');
        await call({ tripId, orderId: stop.orderId, proofImageUrls, note: note.trim() });
      } else if (action === 'reject') {
        const call = httpsCallable(functions, 'rejectPickup');
        await call({ tripId, orderId: stop.orderId, proofImageUrls, reason: reason.trim() });
      } else {
        const call = httpsCallable(functions, 'confirmDeliveryPod');
        await call({ tripId, orderId: stop.orderId, proofImageUrls, otpCode: otp.trim(), note: note.trim() });
      }
      navigation.goBack();
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (!stop) {
    return (
      <View style={styles.page}>
        <Text style={styles.muted}>ไม่พบจุดแวะนี้</Text>
      </View>
    );
  }

  const dial = phone.replace(/[^\d+]/g, '');

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={[styles.badge, pickup ? styles.pickup : styles.dropoff]}>
        {pickup ? '[รับของ - Pickup]' : '[ส่งของ - Drop-off]'}
      </Text>
      <Text style={styles.name}>{name || 'ผู้ติดต่อ'}</Text>
      <Text style={styles.address}>{address || 'ยังไม่มีที่อยู่'}</Text>
      {error ? <Notice tone="danger" text={error} /> : null}
      {stop.tripStatus === 'PLANNED' ? <Notice tone="warn" text="กดเริ่มวิ่งงานจากรายการรอบรถก่อน" /> : null}
      {stop.imagesPurgedAt ? <Notice tone="warn" text="ลบรูปภาพเพื่อประหยัดพื้นที่แล้ว" /> : null}
      <View style={styles.row}>
        <QuietButton label="โทรออก" onPress={() => void Linking.openURL(`tel:${dial}`)} disabled={!dial} />
        <QuietButton
          label="เปิดนำทาง Google Maps"
          onPress={() => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${pin?.lat},${pin?.lng}`)}
          disabled={!pin}
        />
      </View>
      {pickup ? (
        <View style={styles.block}>
          <Text style={styles.heading}>รูปสินค้าต้นฉบับ</Text>
          {purged ? <Text style={styles.muted}>ลบรูปภาพเพื่อประหยัดพื้นที่แล้ว</Text> : null}
          {!purged && photos.length === 0 ? <Text style={styles.muted}>ไม่มีรูปสินค้า</Text> : null}
          {!purged ? (
            <View style={styles.photos}>
              {photos.map((uri) => <Image key={uri} source={{ uri }} style={styles.photo} />)}
            </View>
          ) : null}
        </View>
      ) : null}
      {open ? (
        <View style={styles.block}>
          <Text style={styles.heading}>{pickup ? `รูปยืนยันรับของ ${minProofs}–${maxProofs} รูป` : `รูปยืนยันส่งมอบ ${minProofs}–${maxProofs} รูป`}</Text>
          <Text style={styles.muted}>ระบบย่อแต่ละรูปให้อยู่ที่ไม่เกิน 500 KB</Text>
          <View style={styles.photos}>
            {proofs.map((proof) => (
              <Text key={proof.uri} onPress={() => setProofs((current) => current.filter((item) => item.uri !== proof.uri))} style={styles.remove}>
                เอาออก
              </Text>
            ))}
          </View>
          <View style={styles.photos}>
            {proofs.map((proof) => <Image key={proof.uri} source={{ uri: proof.uri }} style={styles.photo} />)}
          </View>
          <View style={styles.row}>
            <QuietButton label="ถ่ายรูป" onPress={() => void addProof(true)} />
            <QuietButton label="เลือกรูป" onPress={() => void addProof(false)} />
          </View>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="หมายเหตุ ไม่ใส่เบอร์โทร"
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
          {pickup ? (
            <>
              <PrimaryButton label="ยืนยันรับของแล้ว" onPress={() => void submit('pickup')} busy={busy} />
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder="เหตุผลที่ของไม่ตรงปก"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
              <PrimaryButton label="ปฏิเสธรับของ (ของไม่ตรงปก)" onPress={() => void submit('reject')} busy={busy} />
            </>
          ) : (
            <>
              <TextInput
                value={otp}
                onChangeText={(value) => setOtp(value.replace(/\D/g, '').slice(0, 4))}
                keyboardType="number-pad"
                maxLength={4}
                placeholder="รหัสยืนยัน 4 หลัก"
                placeholderTextColor={colors.muted}
                style={styles.otp}
              />
              <PrimaryButton label="ยืนยันส่งมอบสำเร็จ" onPress={() => void submit('dropoff')} busy={busy} />
            </>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  badge: { alignSelf: 'flex-start', borderRadius: 999, fontWeight: '800', overflow: 'hidden', paddingHorizontal: 12, paddingVertical: 6 },
  pickup: { backgroundColor: colors.warnSoft, color: colors.warn },
  dropoff: { backgroundColor: colors.greenSoft, color: colors.greenDark },
  name: { color: colors.ink, fontSize: 22, fontWeight: '800' },
  address: { color: colors.ink, fontSize: 16, lineHeight: 22 },
  muted: { color: colors.muted },
  heading: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  block: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: space.md },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: { borderRadius: 12, height: 96, width: 96 },
  remove: { color: colors.danger, fontWeight: '700' },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  otp: {
    backgroundColor: colors.bg,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 6,
    minHeight: 56,
    paddingHorizontal: 12,
    textAlign: 'center',
  },
});
