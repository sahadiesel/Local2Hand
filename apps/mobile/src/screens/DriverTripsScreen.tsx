import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { isHqAdmin } from '@local2hand/shared';
import { Notice, PrimaryButton } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { callableMessage, functions, requireDb } from '../firebase/client';
import type { DriverStackParamList } from '../navigation/types';
import { colors, space } from '../theme';

interface StopView {
  orderId: string;
  kind: 'PICKUP' | 'DROPOFF';
  sequence: number;
  status: string;
}

interface TripView {
  id: string;
  branchId: string | null;
  tripDate: string;
  vehiclePlate: string;
  status: string;
  stops: StopView[];
}

function readTrip(id: string, data: Record<string, unknown>): TripView | null {
  if (typeof data.driverId !== 'string') return null;
  const stops: StopView[] = Array.isArray(data.stops)
    ? data.stops.flatMap((item, index): StopView[] => {
      if (!item || typeof item !== 'object') return [];
      const raw = item as Record<string, unknown>;
      const kind = raw.kind === 'PICKUP' ? 'PICKUP' : raw.kind === 'DROPOFF' ? 'DROPOFF' : null;
      if (!kind || typeof raw.orderId !== 'string') return [];
      return [{
        orderId: raw.orderId,
        kind,
        sequence: typeof raw.sequence === 'number' ? raw.sequence : index,
        status: typeof raw.status === 'string' ? raw.status : 'PENDING',
      }];
    })
    : [];
  return {
    id,
    branchId: typeof data.branchId === 'string' && data.branchId ? data.branchId : null,
    tripDate: typeof data.tripDate === 'string' ? data.tripDate : '',
    vehiclePlate: typeof data.vehiclePlate === 'string' ? data.vehiclePlate : '',
    status: typeof data.status === 'string' ? data.status : '',
    stops: [...stops].sort((left, right) => left.sequence - right.sequence),
  };
}

export function DriverTripsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<DriverStackParamList>>();
  const { user, profile } = useAuth();
  const homeBranch = profile?.assignedBranchId ?? null;
  const rehearsal = isHqAdmin({ email: user?.email, roles: profile?.roles });
  const [trips, setTrips] = useState<TripView[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return undefined;
    const stop = onSnapshot(
      query(collection(requireDb(), 'delivery_trips'), where('driverId', '==', user.uid)),
      (snap) => {
        setTrips(snap.docs.flatMap((item) => {
          const row = readTrip(item.id, item.data());
          if (!row || (row.status !== 'PLANNED' && row.status !== 'IN_PROGRESS')) return [];
          if (!rehearsal && row.branchId !== homeBranch) return [];
          return [row];
        }).sort((left, right) => left.tripDate.localeCompare(right.tripDate)));
      },
      (cause) => setError(callableMessage(cause)),
    );
    return () => stop();
  }, [user, homeBranch, rehearsal]);

  async function startTrip(tripId: string) {
    if (!functions) return;
    setBusyId(tripId);
    setError('');
    try {
      const call = httpsCallable(functions, 'startDeliveryTrip');
      await call({ tripId });
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>โหมดคนขับ EV</Text>
      <Text style={styles.lead}>รอบที่ได้รับมอบหมาย เรียงจุดรับของและจุดส่งของตามลำดับ</Text>
      {error ? <Notice tone="danger" text={error} /> : null}
      {trips.length === 0 ? <Text style={styles.muted}>ยังไม่มีรอบรถที่ต้องวิ่ง</Text> : null}
      {trips.map((trip) => (
        <View key={trip.id} style={styles.card}>
          <Text style={styles.name}>{trip.tripDate || 'ไม่ระบุวัน'} · {trip.vehiclePlate || 'ไม่ระบุทะเบียน'}</Text>
          <Text style={styles.meta}>{trip.status === 'PLANNED' ? 'รอออกวิ่ง' : 'กำลังวิ่งงาน'}</Text>
          {trip.status === 'PLANNED' ? (
            <PrimaryButton label="เริ่มวิ่งงาน" onPress={() => void startTrip(trip.id)} busy={busyId === trip.id} />
          ) : null}
          {trip.stops.map((stop) => {
            const pickup = stop.kind === 'PICKUP';
            const closed = stop.status !== 'PENDING';
            return (
              <Text
                key={`${stop.sequence}-${stop.kind}`}
                onPress={() => navigation.navigate('DriverStop', { tripId: trip.id, sequence: stop.sequence })}
                style={[styles.stop, pickup ? styles.pickup : styles.dropoff, closed && styles.closed]}
              >
                {`${stop.sequence + 1}. ${pickup ? '[รับของ - Pickup]' : '[ส่งของ - Drop-off]'}${closed ? ' · เสร็จแล้ว' : ''}`}
              </Text>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  lead: { color: colors.muted, lineHeight: 20 },
  muted: { color: colors.muted },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: space.md },
  name: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  meta: { color: colors.muted },
  stop: { borderRadius: 12, fontWeight: '700', overflow: 'hidden', padding: 12 },
  pickup: { backgroundColor: colors.warnSoft, color: colors.warn },
  dropoff: { backgroundColor: colors.greenSoft, color: colors.greenDark },
  closed: { opacity: 0.55 },
});
