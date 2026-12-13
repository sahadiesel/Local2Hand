import React, { useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { claimWindowIsOpen } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { SellerEarnings } from '../components/SellerEarnings';
import { Choice, Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions, requireDb } from '../firebase/client';
import { baht } from '../lib/catalog';
import { useBusinessRules } from '../lib/businessRules';
import {
  ORDER_STATUS_LABEL,
  formatKm,
  formatRemaining,
  readOrder,
  type OrderView,
} from '../lib/orders';
import type { OrdersStackParamList } from '../navigation/types';
import { colors, space } from '../theme';

type Side = 'buy' | 'sell';
type HistoryFilter = 'all' | 'pay' | 'ship' | 'done' | 'claim';

const FILTERS: { id: HistoryFilter; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'pay', label: 'รอชำระ' },
  { id: 'ship', label: 'กำลังจัดส่ง' },
  { id: 'done', label: 'ส่งแล้ว' },
  { id: 'claim', label: 'เคลม' },
];

function matchesFilter(order: OrderView, filter: HistoryFilter): boolean {
  if (filter === 'pay') return order.status === 'RESERVED' || order.status === 'EXPIRED';
  if (filter === 'ship') return order.status === 'PAID' || order.status === 'ASSIGNED' || order.status === 'ASSIGNED_TRIP' || order.status === 'PICKED_UP';
  if (filter === 'done') return order.status === 'DELIVERED' || order.status === 'REFUNDED' || order.status === 'PICKUP_REJECTED' || order.status === 'CANCELLED';
  if (filter === 'claim') return order.status === 'DISPUTED' || order.claim.status !== 'NONE';
  return true;
}

export function OrdersScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<OrdersStackParamList>>();
  const { user } = useAuth();
  const rules = useBusinessRules();
  const [side, setSide] = useState<Side>('buy');
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [bought, setBought] = useState<OrderView[]>([]);
  const [sold, setSold] = useState<OrderView[]>([]);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [windows, setWindows] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    const uid = user.uid;
    const database = requireDb();
    const stopBuy = onSnapshot(query(collection(database, 'orders'), where('buyerId', '==', uid)), (snap) => {
      setBought(sortOrders(snap.docs.flatMap((item) => {
        const row = readOrder(item.id, item.data());
        return row ? [row] : [];
      })));
    }, (cause) => setError(callableMessage(cause)));
    const stopSell = onSnapshot(query(collection(database, 'orders'), where('sellerId', '==', uid)), (snap) => {
      setSold(sortOrders(snap.docs.flatMap((item) => {
        const row = readOrder(item.id, item.data());
        return row ? [row] : [];
      })));
    }, (cause) => setError(callableMessage(cause)));
    return () => {
      stopBuy();
      stopSell();
    };
  }, [user]);

  const rows = (side === 'buy' ? bought : sold).filter((order) => matchesFilter(order, filter));

  async function markReady(order: OrderView) {
    if (!functions) return;
    const windowText = (windows[order.id] ?? order.pickupReady?.windowText ?? '').trim();
    const note = (notes[order.id] ?? order.pickupReady?.note ?? '').trim();
    setBusyId(order.id);
    setError('');
    try {
      const call = httpsCallable(functions, 'markOrderReadyForPickup');
      await call({ orderId: order.id, windowText, note });
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>รายการสั่งซื้อของฉัน</Text>
      <View style={styles.switcher}>
        <Choice label="รายการที่ฉันซื้อ" selected={side === 'buy'} onPress={() => setSide('buy')} />
        <Choice label="รายการที่ฉันขาย" selected={side === 'sell'} onPress={() => setSide('sell')} />
      </View>
      <View style={styles.filters}>
        {FILTERS.map((item) => (
          <Choice key={item.id} label={item.label} selected={filter === item.id} onPress={() => setFilter(item.id)} />
        ))}
      </View>
      <Text style={styles.side}>{side === 'buy' ? 'ประวัติการซื้อ' : 'ประวัติการขาย'}</Text>
      {error ? <Notice tone="danger" text={error} /> : null}
      {rows.length === 0 ? <Text style={styles.muted}>ยังไม่มีรายการ</Text> : null}
      {rows.map((order) => {
        const left = order.reservedUntilMs === null ? 0 : order.reservedUntilMs - now;
        const canPay = side === 'buy' && order.status === 'RESERVED' && left > 0;
        const claimOpen = side === 'buy'
          && order.status === 'DELIVERED'
          && order.claim.status === 'NONE'
          && claimWindowIsOpen(order.claimDeadlineAt, now);
        const claimLeft = order.claimDeadlineAt ? Date.parse(order.claimDeadlineAt) - now : 0;
        const showEarnings = side === 'sell' && (order.status === 'DELIVERED' || order.status === 'DISPUTED' || order.status === 'REFUNDED' || order.claim.status !== 'NONE');
        return (
          <View key={order.id} style={styles.card}>
            {order.imagesPurgedAt ? (
              <View style={styles.purged}>
                <Text style={styles.meta}>ลบรูปภาพเพื่อประหยัดพื้นที่แล้ว</Text>
              </View>
            ) : order.productPhotoUrl ? (
              <Image source={{ uri: order.productPhotoUrl }} style={styles.photo} />
            ) : null}
            <Text style={styles.name}>{order.productTitle}</Text>
            <Text style={styles.meta}>{ORDER_STATUS_LABEL[order.status] ?? order.status}</Text>
            {side === 'buy' && PROGRESS[order.status] ? <Notice tone="ok" text={PROGRESS[order.status]} /> : null}
            {side === 'buy' && order.status === 'PICKED_UP' ? <DeliveryOtp orderId={order.id} /> : null}
            <Text style={styles.meta}>{formatKm(order.distanceKm, order.isEstimatedDistance)} · ค่าส่ง {baht(order.deliveryFee)}</Text>
            <Text style={styles.amount}>{side === 'sell' ? `รับสุทธิ ${baht(order.sellerNet)}` : baht(order.totalBuyerPay)}</Text>
            {side === 'buy' && (order.status === 'DELIVERED' || order.status === 'DISPUTED' || order.claim.status !== 'NONE') ? (
              <Notice tone="warn" text={`แจ้งเคลมสินค้าได้ภายใน ${rules.claimWindowHours} ชั่วโมงหลังรับสินค้า`} />
            ) : null}
            {claimOpen ? <Text style={styles.meta}>เหลือเวลาเคลม {claimLeftLabel(claimLeft)}</Text> : null}
            {claimOpen ? (
              <PrimaryButton label="แจ้งเคลมสินค้า" onPress={() => navigation.navigate('OrderDetail', { orderId: order.id })} />
            ) : null}
            {showEarnings ? <SellerEarnings order={order} rules={rules} /> : null}
            {canPay ? <Text style={styles.meta}>เหลือเวลา {formatRemaining(left)}</Text> : null}
            {canPay ? (
              <PrimaryButton label="จ่ายเงินต่อ" onPress={() => navigation.navigate('Checkout', { orderId: order.id })} />
            ) : null}
            {side === 'buy' && order.status === 'PAID' ? <Notice tone="ok" text="ชำระเงินแล้ว" /> : null}
            {side === 'sell' && order.status === 'RESERVED' ? <Text style={styles.meta}>รอลูกค้าชำระเงิน</Text> : null}
            {side === 'sell' && order.status === 'PAID' ? (
              <View style={styles.form}>
                <TextInput
                  value={windows[order.id] ?? order.pickupReady?.windowText ?? ''}
                  onChangeText={(value) => setWindows((current) => ({ ...current, [order.id]: value }))}
                  placeholder="ช่วงเวลาที่สะดวกให้รถเข้ารับ"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
                <TextInput
                  value={notes[order.id] ?? order.pickupReady?.note ?? ''}
                  onChangeText={(value) => setNotes((current) => ({ ...current, [order.id]: value }))}
                  placeholder="หมายเหตุ ไม่ใส่เบอร์หรือที่อยู่"
                  placeholderTextColor={colors.muted}
                  style={styles.input}
                />
                {order.pickupReady ? <Notice tone="ok" text={`แจ้งแล้ว: ${order.pickupReady.windowText}`} /> : null}
                <PrimaryButton
                  label="พร้อมให้รถ EV เข้ารับของ"
                  onPress={() => void markReady(order)}
                  busy={busyId === order.id}
                />
              </View>
            ) : null}
            <QuietButton label="ดูประวัติการซื้อขาย" onPress={() => navigation.navigate('OrderDetail', { orderId: order.id })} />
          </View>
        );
      })}
    </ScrollView>
  );
}

const PROGRESS: Record<string, string> = {
  ASSIGNED_TRIP: 'รถ EV รับงานแล้ว รอคนขับเข้ารับของ',
  PICKED_UP: 'คนขับรับของแล้ว กำลังนำไปส่ง',
  DELIVERED: 'ส่งมอบสำเร็จ',
};

function DeliveryOtp({ orderId }: { orderId: string }) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!functions) return undefined;
    let live = true;
    const call = httpsCallable<{ orderId: string }, { code?: string }>(functions, 'getMyOrderDeliveryOtp');
    call({ orderId })
      .then((result) => {
        if (live && typeof result.data.code === 'string') setCode(result.data.code);
      })
      .catch((cause) => {
        if (live) setProblem(callableMessage(cause));
      });
    return () => {
      live = false;
    };
  }, [orderId]);
  return (
    <View style={styles.otpBox}>
      <Text style={styles.otpLabel}>รหัสยืนยันรับของ (OTP 4 หลัก)</Text>
      <Text style={styles.otpCode}>{code || '…'}</Text>
      <Text style={styles.meta}>แจ้งรหัสนี้กับคนขับรถ EV ตอนรับของ</Text>
      {problem ? <Text style={styles.meta}>{problem}</Text> : null}
    </View>
  );
}

function claimLeftLabel(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours} ชม. ${minutes} นาที`;
}

function sortOrders(rows: OrderView[]): OrderView[] {
  return [...rows].sort((left, right) => right.createdAtMs - left.createdAtMs);
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  switcher: { flexDirection: 'row', gap: 8 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  side: { color: colors.greenDark, fontSize: 16, fontWeight: '700' },
  muted: { color: colors.muted },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: space.md },
  photo: { borderRadius: 12, height: 120, width: '100%' },
  name: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 14 },
  amount: { color: colors.greenDark, fontSize: 18, fontWeight: '800' },
  form: { gap: 8 },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  purged: {
    alignItems: 'center',
    backgroundColor: colors.warnSoft,
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 88,
    padding: 12,
  },
  otpBox: {
    alignItems: 'center',
    backgroundColor: colors.greenSoft,
    borderRadius: 16,
    gap: 4,
    padding: 16,
  },
  otpLabel: { color: colors.greenDark, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  otpCode: { color: colors.ink, fontSize: 48, fontWeight: '800', letterSpacing: 8 },
});
