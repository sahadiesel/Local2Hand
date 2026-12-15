import React, { useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';
import * as Location from 'expo-location';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  collectionNames,
  emptyVerificationDocs,
  haversineKm,
  isGeoPoint,
  OUTSIDE_BRANCH_SERVICE_MESSAGE,
  resolveBranchForLocation,
  type BankAccount,
  type PrivateProfile,
} from '@local2hand/shared';
import { hasRole, useAuth } from '../auth/AuthContext';
import { Field, Notice, PrimaryButton } from '../components/ui';
import { requireDb } from '../firebase/client';
import { useActiveBranches } from '../lib/branches';
import { useBusinessRules } from '../lib/businessRules';
import { colors, space } from '../theme';

export function PrivateProfileScreen() {
  const rules = useBusinessRules();
  const branches = useActiveBranches();
  const start = { lat: rules.hub.lat, lng: rules.hub.lng };
  const { user, profile, privateProfile, refresh } = useAuth();
  const mapRef = useRef<MapView | null>(null);
  const [fullName, setFullName] = useState(privateProfile?.fullName ?? '');
  const [phone, setPhone] = useState(privateProfile?.phone ?? '');
  const [exactAddress, setExactAddress] = useState(privateProfile?.exactAddress ?? '');
  const savedPin = privateProfile?.location;
  const [pin, setPin] = useState(isGeoPoint(savedPin) ? savedPin : start);
  const [bank, setBank] = useState<BankAccount>(privateProfile?.bankAccount ?? {
    bankCode: '',
    accountNumber: '',
    accountName: '',
    promptPayId: '',
  });
  const [busy, setBusy] = useState(false);

  const branchesReady = branches.length > 0;
  const branch = branchesReady && typeof pin.lat === 'number' && typeof pin.lng === 'number'
    ? resolveBranchForLocation(pin.lat, pin.lng, branches)
    : null;
  const inside = Boolean(branch);
  const km = branch ? haversineKm(pin, branch.hubLocation) : null;
  const seller = hasRole(profile?.roles, 'seller');
  const region: Region = {
    latitude: pin.lat,
    longitude: pin.lng,
    latitudeDelta: 0.08,
    longitudeDelta: 0.08,
  };

  function movePin(lat: number, lng: number) {
    setPin({ lat, lng });
    mapRef.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: 0.05, longitudeDelta: 0.05 });
  }

  async function useCurrentLocation() {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      Alert.alert('ไม่ได้รับอนุญาต', 'เปิดสิทธิ์ตำแหน่งเพื่อดึงพิกัดปัจจุบัน');
      return;
    }
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    movePin(position.coords.latitude, position.coords.longitude);
  }

  async function save() {
    if (!user) return;
    if (!fullName.trim() || !phone.trim() || !exactAddress.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใส่ชื่อ-นามสกุล เบอร์โทร และที่อยู่');
      return;
    }
    if (!branchesReady) {
      Alert.alert('กำลังตรวจสอบพื้นที่', 'รอรายชื่อสาขาสักครู่แล้วลองอีกครั้ง');
      return;
    }
    if (!branch) {
      Alert.alert('พื้นที่นี้ยังไม่เปิดให้บริการ', OUTSIDE_BRANCH_SERVICE_MESSAGE);
      return;
    }
    if (seller && !bank.accountName.trim()) {
      Alert.alert('บัญชีรับเงิน', 'ผู้ขายต้องใส่ชื่อบัญชี');
      return;
    }
    if (seller && !bank.accountNumber.trim() && !bank.promptPayId.trim()) {
      Alert.alert('บัญชีรับเงิน', 'ใส่เลขบัญชีหรือพร้อมเพย์อย่างน้อยหนึ่งอย่าง');
      return;
    }
    setBusy(true);
    try {
      const payload: PrivateProfile = {
        fullName: fullName.trim(),
        phone: phone.trim(),
        exactAddress: exactAddress.trim(),
        location: pin,
        bankAccount: {
          bankCode: bank.bankCode.trim(),
          accountNumber: bank.accountNumber.trim(),
          accountName: bank.accountName.trim(),
          promptPayId: bank.promptPayId.trim(),
        },
        activeDriverIds: privateProfile?.activeDriverIds ?? [],
        rejectionReason: privateProfile?.rejectionReason ?? null,
        verificationDocs: privateProfile?.verificationDocs ?? emptyVerificationDocs(),
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(requireDb(), 'users', user.uid, 'private', 'profile'), payload);
      await updateDoc(doc(requireDb(), collectionNames.users, user.uid), { branchId: branch.id });
      await refresh();
      Alert.alert('บันทึกแล้ว', 'ข้อมูลส่วนตัวอยู่เฉพาะที่คุณ แอดมิน และคนขับที่ได้รับมอบหมายเห็น');
    } catch (error) {
      Alert.alert('บันทึกไม่สำเร็จ', error instanceof Error ? error.message : 'ลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <Field label="ชื่อ-นามสกุลจริง" value={fullName} onChangeText={setFullName} />
      <Field label="เบอร์โทร" keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
      <Field label="ที่อยู่สำหรับรับ-ส่งของ" value={exactAddress} onChangeText={setExactAddress} multiline style={styles.multiline} />
      <Text style={styles.heading}>ปักหมุดจุดรับของ</Text>
      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={region}
        onPress={(event) => movePin(event.nativeEvent.coordinate.latitude, event.nativeEvent.coordinate.longitude)}
      >
        <Marker
          coordinate={{ latitude: pin.lat, longitude: pin.lng }}
          draggable
          onDragEnd={(event) => movePin(event.nativeEvent.coordinate.latitude, event.nativeEvent.coordinate.longitude)}
        />
      </MapView>
      <PrimaryButton label="ใช้ตำแหน่งปัจจุบัน" onPress={useCurrentLocation} />
      <Text style={styles.meta}>
        {!branchesReady
          ? 'กำลังตรวจสอบพื้นที่ให้บริการ'
          : branch && km !== null
            ? `สาขา${branch.name} · ห่างจาก Hub ${km.toFixed(1)} กม. (รัศมี ${branch.serviceRadiusKm} กม.)`
            : OUTSIDE_BRANCH_SERVICE_MESSAGE}
      </Text>
      {branch ? <Notice tone="ok" text={`อยู่ในพื้นที่ให้บริการของสาขา${branch.name}`} /> : null}
      {branchesReady && !branch ? <Notice tone="danger" text={OUTSIDE_BRANCH_SERVICE_MESSAGE} /> : null}
      {seller ? (
        <View style={styles.bank}>
          <Text style={styles.heading}>บัญชีรับเงิน / พร้อมเพย์</Text>
          <Field label="รหัสธนาคาร" value={bank.bankCode} onChangeText={(bankCode) => setBank({ ...bank, bankCode })} />
          <Field label="เลขบัญชี" value={bank.accountNumber} onChangeText={(accountNumber) => setBank({ ...bank, accountNumber })} />
          <Field label="ชื่อบัญชี" value={bank.accountName} onChangeText={(accountName) => setBank({ ...bank, accountName })} />
          <Field label="พร้อมเพย์" value={bank.promptPayId} onChangeText={(promptPayId) => setBank({ ...bank, promptPayId })} />
        </View>
      ) : null}
      <PrimaryButton label="บันทึกข้อมูลส่วนตัว" onPress={save} busy={busy} disabled={!inside} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  heading: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  map: { borderRadius: 16, height: 240, overflow: 'hidden' },
  meta: { color: colors.muted },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  bank: { gap: 10 },
});
