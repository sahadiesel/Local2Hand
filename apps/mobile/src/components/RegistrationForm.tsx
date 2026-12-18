import React, { useEffect, useRef, useState } from 'react';
import { Alert, Image, StyleSheet, Text, View } from 'react-native';
import { PlacePicker } from './PlacePicker';
import * as ImagePicker from 'expo-image-picker';
import { doc, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  collectionNames,
  emptyVerificationDocs,
  registrationIssue,
  type PrivateProfile,
  type SignupChannel,
} from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { requireDb, storage } from '../firebase/client';
import { useActiveBranches } from '../lib/branches';
import { useBusinessRules } from '../lib/businessRules';
import { compressImageToLimit, STANDARD_IMAGE_MAX_BYTES } from '../lib/images';
import { assignHomeBranch, createMembership, takePendingBranchId } from '../lib/membership';
import { colors, space } from '../theme';
import { BranchSelect } from './BranchSelect';
import { Choice, Field, Notice, PrimaryButton } from './ui';

type LocalPhoto = { uri: string; blob: Blob };

function signupOf(user: { email?: string | null; phoneNumber?: string | null; providerData: readonly { providerId: string; email?: string | null; phoneNumber?: string | null }[] }, typedPhone: string): { channel: SignupChannel; account: string } {
  const google = user.providerData.find((item) => item.providerId === 'google.com');
  if (google) return { channel: 'google', account: google.email || user.email || '' };
  const phone = user.providerData.find((item) => item.providerId === 'phone');
  const synthetic = (user.email ?? '').endsWith('@phone.local2hand.app');
  if (phone || synthetic) return { channel: 'phone', account: phone?.phoneNumber || user.phoneNumber || typedPhone.trim() };
  return { channel: 'email', account: user.email || '' };
}

export function RegistrationForm({ onSaved }: { onSaved: () => void }) {
  const rules = useBusinessRules();
  const { branches, ready, error: branchError } = useActiveBranches();
  const { user, profile, privateProfile, refresh } = useAuth();
  const savedName = (privateProfile?.fullName || profile?.displayName || '').trim().split(/\s+/);
  const [firstName, setFirstName] = useState(privateProfile?.firstName || savedName[0] || '');
  const [lastName, setLastName] = useState(privateProfile?.lastName || savedName.slice(1).join(' '));
  const detected = user ? signupOf(user, '') : null;
  const [phone, setPhone] = useState(privateProfile?.phone || (detected?.channel === 'phone' ? detected.account.replace(/^\+66/, '0') : ''));
  const [address, setAddress] = useState(privateProfile?.exactAddress ?? '');
  const [lat, setLat] = useState(privateProfile?.location?.lat ?? rules.hub.lat);
  const [lng, setLng] = useState(privateProfile?.location?.lng ?? rules.hub.lng);
  const [placed, setPlaced] = useState(Boolean(privateProfile?.location));
  const savedPlace = privateProfile?.pickupPlaces.find((place) => place.id === privateProfile.defaultPickupId) ?? privateProfile?.pickupPlaces[0];
  const [placeNote, setPlaceNote] = useState(savedPlace?.note ?? '');
  const [branchId, setBranchId] = useState(() => profile?.branchId || takePendingBranchId() || '');
  const [buyer, setBuyer] = useState(profile?.roles.includes('buyer') ?? true);
  const [seller, setSeller] = useState(profile?.roles.includes('seller') ?? false);
  const [driver, setDriver] = useState(privateProfile?.applyAsDriver ?? profile?.roles.includes('driver') ?? false);
  const [bankCode, setBankCode] = useState(privateProfile?.bankAccount?.bankCode ?? '');
  const [accountNumber, setAccountNumber] = useState(privateProfile?.bankAccount?.accountNumber ?? '');
  const [accountName, setAccountName] = useState(privateProfile?.bankAccount?.accountName ?? '');
  const [nationalId, setNationalId] = useState(privateProfile?.verificationDocs.nationalId ?? '');
  const [license, setLicense] = useState(privateProfile?.verificationDocs.driverLicense ?? '');
  const [nationalFile, setNationalFile] = useState<LocalPhoto | null>(null);
  const [licenseFile, setLicenseFile] = useState<LocalPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const filled = useRef(false);

  useEffect(() => {
    if (!privateProfile || filled.current) return;
    filled.current = true;
    const parts = privateProfile.fullName.trim().split(/\s+/);
    setFirstName((current) => current || privateProfile.firstName || parts[0] || '');
    setLastName((current) => current || privateProfile.lastName || parts.slice(1).join(' '));
    setPhone((current) => current || privateProfile.phone);
    setAddress((current) => current || privateProfile.exactAddress);
    if (privateProfile.location) {
      setLat(privateProfile.location.lat);
      setLng(privateProfile.location.lng);
      setPlaced(true);
    }
    const note = privateProfile.pickupPlaces.find((place) => place.id === privateProfile.defaultPickupId)?.note
      ?? privateProfile.pickupPlaces[0]?.note
      ?? '';
    setPlaceNote((current) => current || note);
    setNationalId((current) => current || privateProfile.verificationDocs.nationalId || '');
    setLicense((current) => current || privateProfile.verificationDocs.driverLicense || '');
  }, [privateProfile]);

  async function pick(which: 'id' | 'license', source: 'library' | 'camera') {
    const permission = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', source === 'camera' ? 'เปิดสิทธิ์กล้องเพื่อถ่ายเอกสาร' : 'เปิดสิทธิ์คลังภาพเพื่ออัปโหลดเอกสาร');
      return;
    }
    const picked = source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (picked.canceled || !picked.assets[0]) return;
    const compressed = await compressImageToLimit(picked.assets[0].uri, STANDARD_IMAGE_MAX_BYTES);
    if (which === 'id') setNationalFile(compressed);
    else setLicenseFile(compressed);
  }

  async function upload(file: LocalPhoto, name: string): Promise<string> {
    if (!user || !storage) throw new Error('ยังอัปโหลดรูปไม่ได้');
    const stored = ref(storage, `kyc_docs/${user.uid}/${name}`);
    await uploadBytes(stored, file.blob, { contentType: 'image/jpeg' });
    const url = await getDownloadURL(stored);
    if (!url.startsWith('https://')) throw new Error('ได้ลิงก์รูปที่ไม่ใช่ https');
    return url;
  }

  async function save() {
    if (!user) return;
    const issue = registrationIssue({
      firstName,
      lastName,
      phone,
      exactAddress: address,
      hasLocation: placed,
      branchId,
      hasNationalId: Boolean(nationalFile || nationalId.startsWith('https://')),
      buyer,
      seller,
      driver,
      bankCode,
      accountNumber,
      accountName,
      hasDriverLicense: Boolean(licenseFile || license.startsWith('https://')),
    });
    if (issue) {
      Alert.alert('ข้อมูลยังไม่ครบ', issue);
      return;
    }
    setBusy(true);
    try {
      const nationalUrl = nationalFile ? await upload(nationalFile, 'national-id.jpg') : nationalId;
      const licenseUrl = driver
        ? (licenseFile ? await upload(licenseFile, 'driver-license.jpg') : license)
        : license;
      const signup = signupOf(user, phone);
      const displayName = `${firstName.trim()} ${lastName.trim()}`;
      const selfRoles = [buyer ? 'buyer' as const : null, seller ? 'seller' as const : null].filter((role) => role !== null);
      await createMembership(user.uid, displayName, selfRoles.length > 0 ? selfRoles : ['buyer']);
      await assignHomeBranch(user.uid, branchId);
      const docs = privateProfile?.verificationDocs ?? emptyVerificationDocs();
      const payload: PrivateProfile = {
        phone: phone.trim(),
        fullName: displayName,
        exactAddress: address.trim(),
        location: { lat, lng },
        pickupPlaces: [{ id: 'home', label: 'บ้าน', exactAddress: address.trim(), note: placeNote.trim(), location: { lat, lng } }],
        defaultPickupId: 'home',
        bankAccount: {
          bankCode: bankCode.trim(),
          accountNumber: accountNumber.trim(),
          accountName: accountName.trim(),
          promptPayId: privateProfile?.bankAccount?.promptPayId ?? '',
        },
        activeDriverIds: privateProfile?.activeDriverIds ?? [],
        rejectionReason: null,
        verificationDocs: {
          nationalId: nationalUrl,
          driverLicense: licenseUrl || null,
          bankBook: docs.bankBook,
        },
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        signupChannel: privateProfile?.signupChannel ?? signup.channel,
        signupAccount: privateProfile?.signupAccount || signup.account,
        applyAsDriver: driver,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(requireDb(), collectionNames.users, user.uid, 'private', 'profile'), payload);
      setNationalId(nationalUrl);
      setLicense(licenseUrl);
      setNationalFile(null);
      setLicenseFile(null);
      await refresh();
      onSaved();
      if (profile) Alert.alert('ส่งให้ตรวจแล้ว', 'สถานะเป็นรออนุมัติ แอดมินจะตรวจข้อมูลและเอกสารที่แนบใหม่');
    } catch (error) {
      Alert.alert('บันทึกไม่สำเร็จ', error instanceof Error ? error.message : 'ลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  const idPreview = nationalFile?.uri || (nationalId.startsWith('https://') ? nationalId : '');
  const licensePreview = licenseFile?.uri || (license.startsWith('https://') ? license : '');
  const revising = Boolean(profile);

  function documents() {
    return (
      <View style={styles.docs}>
        <Text style={styles.heading}>บัตรประชาชน *</Text>
        {idPreview ? <Image source={{ uri: idPreview }} style={styles.photo} /> : <Notice tone="warn" text="ยังไม่มีรูปบัตรประชาชน" />}
        <PrimaryButton label={idPreview ? 'เปลี่ยนจากคลังภาพ' : 'อัปโหลดบัตรประชาชน'} onPress={() => void pick('id', 'library')} disabled={busy} />
        <PrimaryButton label="ถ่ายรูปบัตรใหม่" onPress={() => void pick('id', 'camera')} disabled={busy} />
        {driver ? (
          <>
            <Text style={styles.heading}>ใบขับขี่ *</Text>
            {licensePreview ? <Image source={{ uri: licensePreview }} style={styles.photo} /> : <Notice tone="warn" text="พนักงานส่งต้องมีรูปใบขับขี่" />}
            <PrimaryButton label={licensePreview ? 'เปลี่ยนจากคลังภาพ' : 'อัปโหลดใบขับขี่'} onPress={() => void pick('license', 'library')} disabled={busy} />
            <PrimaryButton label="ถ่ายรูปใบขับขี่ใหม่" onPress={() => void pick('license', 'camera')} disabled={busy} />
          </>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.card}>
      {revising ? <Text style={styles.heading}>แก้ไขข้อมูลและเอกสาร</Text> : null}
      {revising ? documents() : null}
      <Field label="ชื่อ *" value={firstName} onChangeText={setFirstName} />
      <Field label="นามสกุล *" value={lastName} onChangeText={setLastName} />
      <Field label="เบอร์โทร *" keyboardType="phone-pad" value={phone} onChangeText={setPhone} placeholder="0812345678" />
      <Text style={styles.heading}>สาขา *</Text>
      <BranchSelect
        branches={branches}
        value={branchId}
        onChange={setBranchId}
      />
      {!ready ? <Text style={styles.meta}>{branchError || 'กำลังโหลดสาขา'}</Text> : null}
      <Field label="ที่อยู่ *" value={address} onChangeText={setAddress} multiline style={styles.multiline} />
      <Text style={styles.heading}>ตำแหน่งพิกัด *</Text>
      <PlacePicker
        committed={placed ? { latitude: lat, longitude: lng } : null}
        fallback={{ latitude: rules.hub.lat, longitude: rules.hub.lng }}
        note={placeNote}
        onConfirm={({ latitude, longitude, note }) => {
          setLat(latitude);
          setLng(longitude);
          setPlaced(true);
          setPlaceNote(note);
        }}
      />
      <Text style={styles.heading}>บทบาทที่สมัคร *</Text>
      <View style={styles.roles}>
        <Choice label="ผู้ซื้อ" selected={buyer} onPress={() => setBuyer((value) => !value)} />
        <Choice label="ผู้ขาย" selected={seller} onPress={() => setSeller((value) => !value)} />
        <Choice label="พนักงานส่ง" selected={driver} onPress={() => setDriver((value) => !value)} />
      </View>
      <Text style={styles.meta}>admin สาขา กำหนดโดยแอดมินระบบตอนอนุมัติ พนักงานส่งต้องมีใบขับขี่</Text>
      {seller ? (
        <View style={styles.bank}>
          <Text style={styles.heading}>สมุดบัญชี (ข้อมูล ไม่ใช่รูป)</Text>
          <Field label="ธนาคาร *" value={bankCode} onChangeText={setBankCode} placeholder="กสิกรไทย" />
          <Field label="เลขบัญชี *" value={accountNumber} onChangeText={setAccountNumber} keyboardType="number-pad" />
          <Field label="ชื่อบัญชี *" value={accountName} onChangeText={setAccountName} />
        </View>
      ) : null}
      {revising ? null : documents()}
      <PrimaryButton label={revising ? 'บันทึกและส่งให้ตรวจอีกครั้ง' : 'ส่งคำขอลงทะเบียน'} onPress={() => void save()} busy={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 12, padding: space.md },
  heading: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  meta: { color: colors.muted, lineHeight: 20 },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  bank: { gap: 8 },
  docs: { gap: 12 },
  photo: { borderRadius: 12, height: 160, width: '100%' },
});
