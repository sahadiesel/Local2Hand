import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { commissionUsesMinimum, type BusinessRules } from '@local2hand/shared';
import { baht } from '../lib/catalog';
import type { OrderView } from '../lib/orders';
import { colors, space } from '../theme';

function whenText(iso: string | null): string {
  if (!iso) return 'ยังไม่กำหนดวันรับเงิน';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'ยังไม่กำหนดวันรับเงิน';
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
}

export function SellerEarnings({ order, rules }: { order: OrderView; rules: BusinessRules }) {
  const claim = order.claim;
  const discounted = claim.status === 'RESOLVED_DISCOUNT';
  const returned = claim.status === 'RESOLVED_RETURN';
  const saleBase = discounted && claim.adjustedItemPrice !== null ? claim.adjustedItemPrice : order.itemPrice;
  const commission = returned
    ? 0
    : discounted && claim.adjustedCommissionFee !== null
      ? claim.adjustedCommissionFee
      : order.commission;
  const net = returned
    ? 0
    : discounted && claim.adjustedSellerNetPayout !== null
      ? claim.adjustedSellerNetPayout
      : order.sellerNet;
  const held = order.status === 'DISPUTED' || claim.status === 'OPEN';
  const ratePercent = Math.round(rules.commissionRate * 100);
  const usesMinimum = !returned && commissionUsesMinimum(saleBase, rules);
  const commissionLine = returned
    ? 'กรณีคืนสินค้า ค่าคอมมิชชันถูกปรับเป็น 0'
    : usesMinimum
      ? `หักค่าคอมมิชชันขั้นต่ำ ${baht(rules.minCommissionThb)} จากยอดรับจริง ${baht(saleBase)}`
      : `หักค่าคอมมิชชัน ${ratePercent}% จากยอดรับจริง ${baht(saleBase)} เป็น ${baht(commission)}`;
  const payoutWhen = order.payoutEligibleAt ?? order.claimDeadlineAt;

  return (
    <View style={styles.box}>
      <Text style={styles.title}>คำชี้แจงรายได้และเงื่อนไขรับเงิน</Text>
      <Text style={styles.line}>ราคาขาย {baht(order.itemPrice)}</Text>
      {claim.agreedDiscountAmount ? <Text style={styles.line}>ส่วนลดเคลม {baht(claim.agreedDiscountAmount)}</Text> : null}
      <Text style={styles.line}>{commissionLine}</Text>
      <Text style={styles.net}>ยอดรับสุทธิจริง {baht(net)}</Text>
      {order.settledAt ? (
        <Text style={styles.line}>โอนเงินให้ผู้ขายแล้ว</Text>
      ) : held ? (
        <Text style={styles.warn}>มีการแจ้งเคลม เงินถูกระงับจนกว่าจะตกลงกันได้</Text>
      ) : returned ? (
        <Text style={styles.line}>ออเดอร์นี้คืนสินค้าแล้ว จึงไม่มียอดรอโอนให้ผู้ขาย</Text>
      ) : (
        <Text style={styles.line}>จะได้รับเงินหลังครบระยะประกัน {rules.claimWindowHours} ชั่วโมง ({whenText(payoutWhen)})</Text>
      )}
      <Text style={styles.line}>หากตกลงลดราคาโดยไม่คืนของ ค่าคอมมิชชันจะคำนวณใหม่จากราคาหลังส่วนลด และยอดรับสุทธิไม่ติดลบ</Text>
      <Text style={styles.line}>
        หากคืนสินค้า ผู้ขายจ่ายค่าส่งกลับในเรตเดียวกับรอบแรก
        {claim.returnDeliveryFee !== null ? ` ค่าส่งกลับรอบนี้ ${baht(claim.returnDeliveryFee)}` : ''}
      </Text>
      {returned && claim.returnFeeStatus === 'PENDING_SELLER_PAYMENT' && claim.returnFeeQrPayload ? (
        <View style={styles.qr}>
          <Text style={styles.line}>สแกนเพื่อโอนค่าส่งคืน</Text>
          <QRCode value={claim.returnFeeQrPayload} size={180} color={colors.ink} backgroundColor={colors.card} />
        </View>
      ) : null}
      {returned && claim.returnFeeStatus === 'PENDING_SELLER_PAYMENT' && !claim.returnFeeQrPayload ? (
        <Text style={styles.line}>โอนค่าส่งคืนตามยอดด้านบน แอดมินจะบันทึกเมื่อได้รับเงิน</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.greenSoft, borderRadius: 16, gap: 6, padding: space.md },
  title: { color: colors.greenDark, fontSize: 16, fontWeight: '800' },
  line: { color: colors.ink, fontSize: 14, lineHeight: 20 },
  net: { color: colors.greenDark, fontSize: 18, fontWeight: '800' },
  warn: { color: colors.warn, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  qr: { alignItems: 'center', gap: 8, marginTop: 8 },
});
