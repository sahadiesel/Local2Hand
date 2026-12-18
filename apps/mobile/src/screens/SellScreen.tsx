import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { collection, doc, setDoc, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  calcCommission,
  calcSellerNet,
  collectionNames,
  encodeGeohash,
  inspectDisplayName,
  inspectText,
  isGeoPoint,
  OUTSIDE_BRANCH_SERVICE_MESSAGE,
  resolveBranchForLocation,
  STANDARD_IMAGE_MAX_BYTES,
  type ItemCondition,
  type ItemSize,
  type Product,
} from '@local2hand/shared';
import { hasRole, useAuth } from '../auth/AuthContext';
import { Choice, Field, Notice, PrimaryButton } from '../components/ui';
import { requireDb, storage } from '../firebase/client';
import { describeArea } from '../lib/area';
import { compressImageToLimit } from '../lib/images';
import { CONDITION_LABEL, PRODUCT_CATEGORIES, SIZE_LABEL, baht } from '../lib/catalog';
import { useActiveBranches } from '../lib/branches';
import { useBusinessRules } from '../lib/businessRules';
import { colors, space } from '../theme';

export function SellScreen() {
  const rules = useBusinessRules();
  const { branches, ready: branchesReady } = useActiveBranches();
  const { user, profile, privateProfile } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<(typeof PRODUCT_CATEGORIES)[number]>(PRODUCT_CATEGORIES[0]);
  const [condition, setCondition] = useState<ItemCondition>('USED');
  const [size, setSize] = useState<ItemSize>('M');
  const [priceText, setPriceText] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [publishNow, setPublishNow] = useState(false);
  const [busy, setBusy] = useState(false);

  const price = Number(priceText);
  const priceOk = Number.isFinite(price) && price > 0;
  const quote = useMemo(() => {
    if (!priceOk) return null;
    return { commission: calcCommission(price, rules), net: calcSellerNet(price, rules) };
  }, [price, priceOk, rules]);

  const savedPin = privateProfile?.location;
  const pin = isGeoPoint(savedPin) ? savedPin : null;
  const branch = pin && branches.length > 0 ? resolveBranchForLocation(pin.lat, pin.lng, branches) : null;
  const textWarning = [title, description].map(inspectText).find((item) => !item.allowed);

  async function addPhotos(fromCamera: boolean) {
    if (photos.length >= 5) return;
    const permission = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', fromCamera ? 'เปิดสิทธิ์กล้องก่อน' : 'เปิดสิทธิ์คลังภาพก่อน');
      return;
    }
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsMultipleSelection: true,
          selectionLimit: 5 - photos.length,
          quality: 1,
        });
    if (result.canceled) return;
    setPhotos((current) => [...current, ...result.assets.map((asset) => asset.uri)].slice(0, 5));
  }

  async function publish() {
    if (!user || !storage) return;
    if (inspectDisplayName(profile?.displayName ?? '')) {
      Alert.alert('ยังไม่มีชื่อที่แสดงผล', 'ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนลงขาย');
      return;
    }
    if (!hasRole(profile?.roles, 'seller')) {
      Alert.alert('ยังไม่ใช่ผู้ขาย', 'เปิดบทบาทผู้ขายในแท็บโปรไฟล์ก่อน');
      return;
    }
    if (!branchesReady) {
      Alert.alert('กำลังโหลดสาขา', 'รายชื่อสาขายังมาไม่ถึง');
      return;
    }
    if (branches.length === 0) {
      Alert.alert('ยังไม่มีสาขา', 'ยังไม่มีสาขาที่เปิดให้บริการ');
      return;
    }
    if (!pin || !branch) {
      Alert.alert('พื้นที่นี้ยังไม่เปิดให้บริการ', pin ? OUTSIDE_BRANCH_SERVICE_MESSAGE : 'บันทึกพิกัดรับของในโปรไฟล์ส่วนตัวก่อน');
      return;
    }
    if (title.trim().length < 2 || description.trim().length < 10) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใส่ชื่อสินค้าและรายละเอียดอย่างน้อย 10 ตัวอักษร');
      return;
    }
    if (textWarning) {
      Alert.alert('มีข้อมูลติดต่อ', textWarning.reasons.includes('thai_phone')
        ? 'ห้ามใส่เบอร์โทรในประกาศ'
        : 'ห้ามชวนติดต่อนอกแอป');
      return;
    }
    if (!quote || quote.net <= 0) {
      Alert.alert('ราคาต่ำเกินไป', `ค่าบริการขั้นต่ำ ${rules.minCommissionThb} บาท ทำให้ยอดรับสุทธิติดลบ`);
      return;
    }
    if (photos.length < 2 || photos.length > 5) {
      Alert.alert('รูปไม่ครบ', 'ใช้รูป 2 ถึง 5 รูป');
      return;
    }

    setBusy(true);
    try {
      await updateDoc(doc(requireDb(), collectionNames.users, user.uid), { branchId: branch.id });
      const approxAreaText = await describeArea(pin.lat, pin.lng);
      const approxGeoHash = encodeGeohash(pin.lat, pin.lng, 6);
      const productRef = doc(collection(requireDb(), collectionNames.products));
      const photoUrls: string[] = [];
      for (let index = 0; index < photos.length; index += 1) {
        const photo = photos[index];
        if (!photo) continue;
        const compressed = await compressImageToLimit(photo, STANDARD_IMAGE_MAX_BYTES);
        const file = ref(storage, `products/${user.uid}/${productRef.id}/${index}.jpg`);
        await uploadBytes(file, compressed.blob, { contentType: 'image/jpeg' });
        photoUrls.push(await getDownloadURL(file));
      }
      const payload: Product = {
        sellerId: user.uid,
        title: title.trim(),
        description: description.trim(),
        category,
        condition,
        price,
        size,
        photoUrls,
        approxAreaText,
        approxGeoHash,
        status: publishNow ? 'ACTIVE' : 'PENDING_APPROVAL',
        moderationNote: null,
        reservedOrderId: null,
        reservedUntil: null,
        imagesPurgedAt: null,
        branchId: branch.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await setDoc(productRef, payload);
      setTitle('');
      setDescription('');
      setPriceText('');
      setPhotos([]);
      Alert.alert(
        'บันทึกแล้ว',
        payload.status === 'ACTIVE'
          ? 'สินค้าอยู่ในฟีดแล้ว'
          : 'สถานะ PENDING_APPROVAL จะไม่โผล่ในฟีด จนกว่าจะเปิดสวิตช์ทดสอบหรือเปลี่ยนเป็น ACTIVE',
      );
    } catch (error) {
      Alert.alert('ลงขายไม่สำเร็จ', error instanceof Error ? error.message : 'ลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      {inspectDisplayName(profile?.displayName ?? '') ? (
        <Notice tone="warn" text="ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนลงขาย" />
      ) : null}
      {!hasRole(profile?.roles, 'seller') ? (
        <Notice tone="warn" text="เปิดบทบาทผู้ขายในแท็บโปรไฟล์ก่อนลงประกาศ" />
      ) : null}
      {branch ? <Notice tone="ok" text={`สินค้านี้จะอยู่ในสาขา${branch.name}`} /> : null}
      {!pin ? <Notice tone="warn" text="ตั้งพิกัดรับของในโปรไฟล์ส่วนตัวก่อน" /> : null}
      {pin && branches.length > 0 && !branch ? <Notice tone="warn" text={OUTSIDE_BRANCH_SERVICE_MESSAGE} /> : null}
      <Text style={styles.heading}>รูปสินค้า 2–5 รูป</Text>
      <Text style={styles.hint}>แต่ละรูปไม่เกิน 500 KB ระบบจะย่อความกว้างไม่เกิน 1,280 พิกเซลให้อัตโนมัติ</Text>
      <View style={styles.row}>
        <PrimaryButton label="ถ่ายรูป" onPress={() => addPhotos(true)} />
        <PrimaryButton label="เลือกจากเครื่อง" onPress={() => addPhotos(false)} />
      </View>
      <View style={styles.photos}>
        {photos.map((uri) => (
          <Pressable key={uri} onPress={() => setPhotos((current) => current.filter((item) => item !== uri))}>
            <Image source={{ uri }} style={styles.thumb} />
            <Text style={styles.remove}>เอาออก</Text>
          </Pressable>
        ))}
      </View>
      <Field label="ชื่อสินค้า" value={title} onChangeText={setTitle} />
      <Field label="รายละเอียด" value={description} onChangeText={setDescription} multiline style={styles.multiline} />
      {textWarning ? (
        <Notice
          tone="danger"
          text={textWarning.reasons.includes('thai_phone') ? 'ห้ามใส่เบอร์โทรในประกาศ' : 'ห้ามชวนติดต่อนอกแอป เช่น ไลน์ หรือโทร'}
        />
      ) : null}
      <Text style={styles.heading}>หมวดหมู่</Text>
      <View style={styles.wrap}>
        {PRODUCT_CATEGORIES.map((item) => (
          <Choice key={item} label={item} selected={category === item} onPress={() => setCategory(item)} />
        ))}
      </View>
      <Text style={styles.heading}>สภาพ</Text>
      <View style={styles.row}>
        {(['NEW', 'USED'] as const).map((item) => (
          <Choice key={item} label={CONDITION_LABEL[item]} selected={condition === item} onPress={() => setCondition(item)} />
        ))}
      </View>
      <Text style={styles.heading}>ขนาดพัสดุ</Text>
      <View style={styles.row}>
        {(['S', 'M', 'L'] as const).map((item) => (
          <Choice key={item} label={SIZE_LABEL[item]} selected={size === item} onPress={() => setSize(item)} />
        ))}
      </View>
      <Field label="ราคาขาย (บาท)" keyboardType="number-pad" value={priceText} onChangeText={setPriceText} />
      <View style={styles.quote}>
        <Text style={styles.quoteTitle}>ยอดที่คุณจะได้รับ</Text>
        {quote ? (
          <>
            <Text style={styles.quoteLine}>
              ค่าบริการตัวกลาง {baht(quote.commission)} ({Math.round(rules.commissionRate * 1000) / 10}% ขั้นต่ำ {baht(rules.minCommissionThb)})
            </Text>
            <Text style={styles.net}>รับสุทธิ {baht(quote.net)}</Text>
          </>
        ) : (
          <Text style={styles.quoteLine}>ใส่ราคาเพื่อดูยอดหลังหักค่าบริการ</Text>
        )}
      </View>
      <View style={styles.switchRow}>
        <View style={styles.switchCopy}>
          <Text style={styles.heading}>เผยแพร่ในฟีดทันที (ทดสอบ)</Text>
          <Text style={styles.hint}>ปิดไว้จะบันทึกเป็น PENDING_APPROVAL เปิดเมื่ออยากให้โผล่ในฟีดโดยไม่รอแอดมิน</Text>
        </View>
        <Switch value={publishNow} onValueChange={setPublishNow} />
      </View>
      <PrimaryButton label="ลงขาย" onPress={publish} busy={busy} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  heading: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { borderRadius: 12, height: 88, width: 88 },
  remove: { color: colors.danger, fontSize: 12, textAlign: 'center' },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  quote: { backgroundColor: colors.greenSoft, borderRadius: 16, gap: 4, padding: 14 },
  quoteTitle: { color: colors.greenDark, fontWeight: '700' },
  quoteLine: { color: colors.ink, fontSize: 14 },
  net: { color: colors.greenDark, fontSize: 20, fontWeight: '800' },
  switchRow: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  switchCopy: { flex: 1, gap: 4 },
});
