import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { colors } from '../theme';
import { PinMap } from './PinMap';
import { Field, Notice, PrimaryButton } from './ui';

type Point = { latitude: number; longitude: number };

async function readCurrentPoint(): Promise<Point | null> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') return null;
  const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { latitude: position.coords.latitude, longitude: position.coords.longitude };
}

export function PlacePicker({
  committed,
  fallback,
  note,
  onConfirm,
}: {
  committed: Point | null;
  fallback: Point;
  note: string;
  onConfirm: (value: Point & { note: string }) => void;
}) {
  const touched = useRef(false);
  const [draft, setDraft] = useState<Point>(committed ?? fallback);
  const [draftNote, setDraftNote] = useState(note);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const point = await readCurrentPoint();
      if (cancel || touched.current || !point) return;
      setDraft(point);
    })();
    return () => {
      cancel = true;
    };
  }, []);

  function moveDraft(point: Point) {
    touched.current = true;
    setDraft(point);
  }

  async function jumpToCurrent() {
    setLocating(true);
    try {
      const point = await readCurrentPoint();
      if (!point) {
        Alert.alert('ไม่ได้รับตำแหน่ง', 'เปิดสิทธิ์ตำแหน่ง แล้วกดตำแหน่งปัจจุบันอีกครั้ง');
        return;
      }
      moveDraft(point);
    } finally {
      setLocating(false);
    }
  }

  return (
    <View style={styles.box}>
      <Text style={styles.meta}>หมุดเริ่มที่ตำแหน่งปัจจุบัน แตะแผนที่หรือลากหมุดเพื่อเลือกจุดอื่น แล้วกดยืนยันตำแหน่ง</Text>
      <PinMap
        latitude={draft.latitude}
        longitude={draft.longitude}
        placed
        onPlace={(latitude, longitude) => moveDraft({ latitude, longitude })}
      />
      <PrimaryButton label="ตำแหน่งปัจจุบัน" onPress={() => void jumpToCurrent()} busy={locating} />
      <Field
        label="คำอธิบายสถานที่เพิ่มเติม"
        value={draftNote}
        onChangeText={setDraftNote}
        multiline
        style={styles.note}
        placeholder="เช่น บ้านเลขที่ ซอย หรือจุดสังเกต"
      />
      <PrimaryButton
        label="ยืนยันตำแหน่ง"
        onPress={() => onConfirm({ latitude: draft.latitude, longitude: draft.longitude, note: draftNote.trim() })}
      />
      {committed ? (
        <Notice tone="ok" text="ยืนยันตำแหน่งแล้ว แก้หมุดได้ แล้วกดยืนยันตำแหน่งอีกครั้ง" />
      ) : (
        <Notice tone="warn" text="ยังไม่ได้ยืนยันตำแหน่ง" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8 },
  meta: { color: colors.muted, lineHeight: 20 },
  note: { minHeight: 72, textAlignVertical: 'top' },
});
