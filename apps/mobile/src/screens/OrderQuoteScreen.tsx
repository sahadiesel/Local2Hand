import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { httpsCallable } from 'firebase/functions';
import { Notice, PrimaryButton } from '../components/ui';
import { callableMessage, functions } from '../firebase/client';
import { baht } from '../lib/catalog';
import { formatKm, readCreatedOrderId, readQuote, type QuoteView } from '../lib/orders';
import type { FeedStackParamList } from '../navigation/types';
import { colors, space } from '../theme';

export function OrderQuoteScreen() {
  const route = useRoute<RouteProp<FeedStackParamList, 'OrderQuote'>>();
  const navigation = useNavigation<NativeStackNavigationProp<FeedStackParamList>>();
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        if (!functions) throw new Error('ยังไม่ได้ตั้งค่า Firebase');
        const call = httpsCallable(functions, 'previewOrderQuote');
        const result = await call({ productId: route.params.productId });
        const next = readQuote(result.data);
        if (!next) throw new Error('อ่านยอดสั่งซื้อไม่สำเร็จ');
        if (!cancelled) setQuote(next);
      } catch (cause) {
        if (!cancelled) setError(callableMessage(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [route.params.productId]);

  async function confirm() {
    if (!functions || !quote) return;
    setBusy(true);
    setError('');
    try {
      const call = httpsCallable(functions, 'createOrderAndReserve');
      const result = await call({ productId: quote.productId });
      const orderId = readCreatedOrderId(result.data);
      if (!orderId) throw new Error('สร้างออเดอร์ไม่สำเร็จ');
      navigation.replace('Checkout', { orderId });
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>สรุปคำสั่งซื้อ</Text>
      <Notice tone="ok" text="ไม่แสดงเบอร์โทรหรือที่อยู่จริงของอีกฝ่าย ระยะทางคำนวณฝั่งเซิร์ฟเวอร์" />
      {loading ? <Text style={styles.muted}>กำลังคำนวณค่าส่ง…</Text> : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      {quote ? (
        <View style={styles.card}>
          <Text style={styles.name}>{quote.productTitle}</Text>
          <Row label="ราคาสินค้า" value={baht(quote.itemPrice)} />
          <Row label="ระยะทาง" value={formatKm(quote.distanceKm, quote.isEstimatedDistance)} />
          <Row label="ค่าขนส่ง" value={baht(quote.deliveryFee)} />
          <Text style={styles.totalLabel}>ยอดรวมที่ต้องจ่าย</Text>
          <Text style={styles.total}>{baht(quote.totalBuyerPay)}</Text>
          {quote.alreadyReserved ? <Notice tone="warn" text="คุณล็อกสินค้านี้อยู่แล้ว ยอดนี้คือยอดที่ล็อกไว้" /> : null}
          <PrimaryButton
            label={quote.alreadyReserved ? 'ไปหน้าชำระเงิน' : 'ยืนยันและล็อกสินค้า (15 นาที)'}
            onPress={() => void confirm()}
            busy={busy}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 10, padding: space.md },
  name: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  muted: { color: colors.muted, fontSize: 15 },
  value: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  totalLabel: { color: colors.muted, marginTop: 8 },
  total: { color: colors.greenDark, fontSize: 32, fontWeight: '800' },
});
