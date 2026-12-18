import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PlacePicker } from '../components/PlacePicker';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  MAX_PICKUP_PLACES,
  collectionNames,
  emptyVerificationDocs,
  haversineKm,
  OUTSIDE_BRANCH_SERVICE_MESSAGE,
  isGeoPoint,
  nearestBranchHub,
  pickupPlacesIssue,
  resolveBranchForLocation,
  type BankAccount,
  type PickupPlace,
  type PrivateProfile,
} from '@local2hand/shared';
import { hasRole, useAuth } from '../auth/AuthContext';
import { BranchSelect } from '../components/BranchSelect';
import { Choice, Field, Notice, PrimaryButton, QuietButton } from '../components/ui';
import { requireDb } from '../firebase/client';
import { useActiveBranches } from '../lib/branches';
import { useBusinessRules } from '../lib/businessRules';
import { colors, space } from '../theme';

type PlaceDraft = {
  id: string;
  label: string;
  exactAddress: string;
  note: string;
  lat: number;
  lng: number;
  confirmed: boolean;
};

function newPlaceId(): string {
  return `p${Date.now().toString(36)}`;
}

export function PrivateProfileScreen() {
  const rules = useBusinessRules();
  const { branches, ready, error: branchError } = useActiveBranches();
  const start = { lat: rules.hub.lat, lng: rules.hub.lng };
  const snapped = useRef(false);
  const { user, profile, privateProfile, refresh } = useAuth();
  const [fullName, setFullName] = useState(privateProfile?.fullName ?? '');
  const [phone, setPhone] = useState(privateProfile?.phone ?? '');
  const [places, setPlaces] = useState<PlaceDraft[]>(() => {
    const saved = privateProfile?.pickupPlaces ?? [];
    if (saved.length > 0) {
      return saved.map((place) => ({
        id: place.id,
        label: place.label,
        exactAddress: place.exactAddress,
        note: place.note,
        lat: place.location.lat,
        lng: place.location.lng,
        confirmed: true,
      }));
    }
    return [{
      id: 'home',
      label: 'จุดรับของ',
      exactAddress: privateProfile?.exactAddress ?? '',
      note: '',
      lat: privateProfile?.location?.lat ?? start.lat,
      lng: privateProfile?.location?.lng ?? start.lng,
      confirmed: Boolean(privateProfile?.location),
    }];
  });
  const [defaultId, setDefaultId] = useState(privateProfile?.defaultPickupId ?? places[0]?.id ?? 'home');
  const [selectedId, setSelectedId] = useState(defaultId);
  const [bank, setBank] = useState<BankAccount>(privateProfile?.bankAccount ?? {
    bankCode: '',
    accountNumber: '',
    accountName: '',
    promptPayId: '',
  });
  const [chosenBranch, setChosenBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = places.find((place) => place.id === selectedId) ?? places[0];

  useEffect(() => {
    if (!ready || snapped.current || branches.length === 0) return;
    snapped.current = true;
    const saved = isGeoPoint(privateProfile?.location) ? privateProfile.location : null;
    const origin = saved ?? { lat: start.lat, lng: start.lng };
    const nearest = nearestBranchHub(origin.lat, origin.lng, branches);
    const hub = nearest?.branch ?? branches.find((item) => item.isHeadquarters) ?? branches[0];
    setChosenBranch(hub.id);
  }, [ready, branches, privateProfile?.location, start.lat, start.lng]);

  const branchesReady = branches.length > 0;
  const branch = branchesReady && selected
    ? resolveBranchForLocation(selected.lat, selected.lng, branches)
    : null;
  const inside = Boolean(branch);
  const km = branch && selected ? haversineKm({ lat: selected.lat, lng: selected.lng }, branch.hubLocation) : null;
  const seller = hasRole(profile?.roles, 'seller');
  function patchSelected(partial: Partial<PlaceDraft>) {
    if (!selected) return;
    setPlaces((current) => current.map((place) => (place.id === selected.id ? { ...place, ...partial } : place)));
  }

  function choosePlace(id: string) {
    setSelectedId(id);
  }

  function addPlace() {
    if (places.length >= MAX_PICKUP_PLACES) {
      Alert.alert('ครบแล้ว', `กำหนดจุดรับของได้ไม่เกิน ${MAX_PICKUP_PLACES} จุด`);
      return;
    }
    const id = newPlaceId();
    const next: PlaceDraft = {
      id,
      label: `จุดที่ ${places.length + 1}`,
      exactAddress: '',
      note: '',
      lat: selected?.lat ?? start.lat,
      lng: selected?.lng ?? start.lng,
      confirmed: false,
    };
    setPlaces((current) => [...current, next]);
    setSelectedId(id);
  }

  function removePlace(id: string) {
    if (places.length <= 1) {
      Alert.alert('ลบไม่ได้', 'ต้องมีจุดรับของอย่างน้อย 1 จุด');
      return;
    }
    const next = places.filter((place) => place.id !== id);
    setPlaces(next);
    if (defaultId === id) setDefaultId(next[0].id);
    if (selectedId === id) setSelectedId(next[0].id);
  }

  async function save() {
    if (!user || !selected) return;
    if (!fullName.trim() || !phone.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'ใส่ชื่อ-นามสกุล และเบอร์โทร');
      return;
    }
    const pickupPlaces: PickupPlace[] = places.map((place) => ({
      id: place.id,
      label: place.label.trim(),
      exactAddress: place.exactAddress.trim(),
      note: place.note.trim(),
      location: { lat: place.lat, lng: place.lng },
    }));
    if (places.some((place) => !place.confirmed)) {
      Alert.alert('ยังไม่ได้ยืนยันตำแหน่ง', 'กดยืนยันตำแหน่งของทุกจุดรับของ');
      return;
    }
    const issue = pickupPlacesIssue(pickupPlaces, defaultId);
    if (issue) {
      Alert.alert('จุดรับของไม่ครบ', issue);
      return;
    }
    if (!ready) {
      Alert.alert('กำลังโหลดสาขา', branchError || 'รายชื่อสาขายังมาไม่ถึง');
      return;
    }
    if (branches.length === 0) {
      Alert.alert('ยังไม่มีสาขา', branchError || 'ยังไม่มีสาขาที่เปิดให้บริการ');
      return;
    }
    for (const place of pickupPlaces) {
      if (!resolveBranchForLocation(place.location.lat, place.location.lng, branches)) {
        Alert.alert(OUTSIDE_BRANCH_SERVICE_MESSAGE, place.label);
        return;
      }
    }
    const home = pickupPlaces.find((place) => place.id === defaultId) ?? pickupPlaces[0];
    const homeBranch = resolveBranchForLocation(home.location.lat, home.location.lng, branches);
    if (!homeBranch) return;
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
        exactAddress: home.exactAddress,
        location: home.location,
        pickupPlaces,
        defaultPickupId: home.id,
        bankAccount: {
          bankCode: bank.bankCode.trim(),
          accountNumber: bank.accountNumber.trim(),
          accountName: bank.accountName.trim(),
          promptPayId: bank.promptPayId.trim(),
        },
        activeDriverIds: privateProfile?.activeDriverIds ?? [],
        rejectionReason: privateProfile?.rejectionReason ?? null,
        verificationDocs: privateProfile?.verificationDocs ?? emptyVerificationDocs(),
        firstName: privateProfile?.firstName ?? '',
        lastName: privateProfile?.lastName ?? '',
        signupChannel: privateProfile?.signupChannel ?? null,
        signupAccount: privateProfile?.signupAccount ?? '',
        applyAsDriver: privateProfile?.applyAsDriver ?? false,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(requireDb(), 'users', user.uid, 'private', 'profile'), payload);
      await updateDoc(doc(requireDb(), collectionNames.users, user.uid), { branchId: homeBranch.id });
      await refresh();
      Alert.alert('บันทึกแล้ว', 'จุดเริ่มต้นใช้เป็นจุดรับของหลักของบัญชีนี้');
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
      <Text style={styles.heading}>พื้นที่ให้บริการ</Text>
      <BranchSelect
        branches={branches}
        value={chosenBranch}
        onChange={(id) => {
          setChosenBranch(id);
        }}
      />
      {!ready ? <Text style={styles.meta}>{branchError || 'กำลังโหลดสาขา'}</Text> : null}
      <Text style={styles.heading}>จุดรับของ สูงสุด {MAX_PICKUP_PLACES} จุด</Text>
      <Text style={styles.meta}>เลือกจุดที่จะแก้บนแผนที่ แล้วกำหนดได้หนึ่งจุดเป็นค่าเริ่มต้น</Text>
      {selected ? (
        <>
          <PlacePicker
            key={selected.id}
            committed={selected.confirmed ? { latitude: selected.lat, longitude: selected.lng } : null}
            fallback={{ latitude: selected.lat, longitude: selected.lng }}
            note={selected.note}
            onConfirm={({ latitude, longitude, note }) => patchSelected({ lat: latitude, lng: longitude, note, confirmed: true })}
          />
          <Field label="ชื่อจุด" value={selected.label} onChangeText={(label) => patchSelected({ label })} />
          <Field
            label="ที่อยู่จุดนี้"
            value={selected.exactAddress}
            onChangeText={(exactAddress) => patchSelected({ exactAddress })}
            multiline
            style={styles.multiline}
          />
          <Text style={styles.meta}>
            {!branchesReady
              ? 'กำลังตรวจสอบพื้นที่ให้บริการ'
              : branch && km !== null
                ? `สาขา${branch.name} · ห่างจาก Hub ${km.toFixed(1)} กม. (รัศมี ${branch.serviceRadiusKm} กม.)`
                : OUTSIDE_BRANCH_SERVICE_MESSAGE}
          </Text>
          {branch ? <Notice tone="ok" text={`อยู่ในพื้นที่ให้บริการของสาขา${branch.name}`} /> : null}
          {branchesReady && !branch ? <Notice tone="danger" text={OUTSIDE_BRANCH_SERVICE_MESSAGE} /> : null}
        </>
      ) : null}
      <View style={styles.list}>
        {places.map((place) => (
          <View key={place.id} style={styles.row}>
            <Pressable onPress={() => choosePlace(place.id)} style={styles.rowLabel}>
              <Text style={styles.placeName}>{place.label || 'ยังไม่ตั้งชื่อ'}</Text>
              <Text style={styles.meta}>{place.id === selectedId ? 'กำลังแก้บนแผนที่' : place.exactAddress || 'ยังไม่มีที่อยู่'}</Text>
            </Pressable>
            <Choice label={place.id === defaultId ? 'ค่าเริ่มต้น' : 'ตั้งเป็นค่าเริ่มต้น'} selected={place.id === defaultId} onPress={() => setDefaultId(place.id)} />
            <QuietButton label="ลบ" onPress={() => removePlace(place.id)} />
          </View>
        ))}
      </View>
      <QuietButton label="เพิ่มจุดรับของ" onPress={addPlace} disabled={places.length >= MAX_PICKUP_PLACES} />
      {seller ? (
        <View style={styles.bank}>
          <Text style={styles.heading}>บัญชีรับเงิน / พร้อมเพย์</Text>
          <Field label="รหัสธนาคาร" value={bank.bankCode} onChangeText={(bankCode) => setBank({ ...bank, bankCode })} />
          <Field label="เลขบัญชี" value={bank.accountNumber} onChangeText={(accountNumber) => setBank({ ...bank, accountNumber })} />
          <Field label="ชื่อบัญชี" value={bank.accountName} onChangeText={(accountName) => setBank({ ...bank, accountName })} />
          <Field label="พร้อมเพย์" value={bank.promptPayId} onChangeText={(promptPayId) => setBank({ ...bank, promptPayId })} />
        </View>
      ) : null}
      <PrimaryButton label="บันทึกข้อมูลส่วนตัว" onPress={() => void save()} busy={busy} disabled={places.length === 0} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  heading: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  meta: { color: colors.muted },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  list: { gap: 10 },
  row: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: 12 },
  rowLabel: { gap: 2 },
  placeName: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  bank: { gap: 10 },
});
