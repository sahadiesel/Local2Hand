import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import type { Receipt, ReceiptKind } from '@local2hand/shared';
import { QuietButton } from './ui';
import { callableMessage, requireDb } from '../firebase/client';
import { loadThaiFont, renderReceiptPdf } from '../lib/receiptPdf';
import type { OrderView } from '../lib/orders';
import { colors, space } from '../theme';

const BUYER_KINDS = new Set<ReceiptKind>(['BUYER_DELIVERY', 'ORDER_SUMMARY']);
const SELLER_KINDS = new Set<ReceiptKind>(['SELLER_COMMISSION', 'SELLER_RETURN_DELIVERY']);

function readReceipt(data: Record<string, unknown>): Receipt | null {
  const kind = data.kind;
  const snapshot = data.issuerSnapshot;
  if (typeof data.number !== 'string' || typeof data.orderId !== 'string' || typeof data.targetUid !== 'string') return null;
  if (kind !== 'SELLER_COMMISSION' && kind !== 'BUYER_DELIVERY' && kind !== 'SELLER_RETURN_DELIVERY' && kind !== 'ORDER_SUMMARY') return null;
  if (!snapshot || typeof snapshot !== 'object') return null;
  const issuer = snapshot as Record<string, unknown>;
  const lines = Array.isArray(data.lines)
    ? data.lines.flatMap((line) => {
        if (!line || typeof line !== 'object') return [];
        const row = line as { label?: unknown; amount?: unknown };
        if (typeof row.label !== 'string' || typeof row.amount !== 'number') return [];
        return [{ label: row.label, amount: row.amount }];
      })
    : [];
  return {
    number: data.number,
    kind,
    orderId: data.orderId,
    targetUid: data.targetUid,
    lines,
    total: typeof data.total === 'number' ? data.total : 0,
    issuerSnapshot: {
      name: typeof issuer.name === 'string' ? issuer.name : 'Local2Hand',
      address: typeof issuer.address === 'string' ? issuer.address : '',
      phone: typeof issuer.phone === 'string' ? issuer.phone : '',
      taxId: typeof issuer.taxId === 'string' ? issuer.taxId : '',
      footerNote: typeof issuer.footerNote === 'string' ? issuer.footerNote : '',
    },
    batchId: typeof data.batchId === 'string' ? data.batchId : null,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  };
}

export function OrderPapers({ order, uid, isBuyer, isSeller }: {
  order: OrderView;
  uid: string;
  isBuyer: boolean;
  isSeller: boolean;
}) {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const database = requireDb();
    return onSnapshot(query(collection(database, 'receipts'), where('targetUid', '==', uid)), (snap) => {
      setReceipts(snap.docs.flatMap((item) => {
        const row = readReceipt(item.data());
        return row && row.orderId === order.id ? [row] : [];
      }));
    }, (cause) => setError(callableMessage(cause)));
  }, [order.id, uid]);

  const visible = receipts.filter((receipt) => (
    (isBuyer && BUYER_KINDS.has(receipt.kind)) || (isSeller && SELLER_KINDS.has(receipt.kind))
  ));

  async function savePdf(receipt: Receipt) {
    setBusy(receipt.number);
    setError('');
    try {
      const bytes = await renderReceiptPdf(await loadThaiFont(), receipt);
      let binary = '';
      bytes.forEach((value) => {
        binary += String.fromCharCode(value);
      });
      const uri = `${FileSystem.cacheDirectory ?? ''}${receipt.number}.pdf`;
      await FileSystem.writeAsStringAsync(uri, globalThis.btoa(binary), { encoding: FileSystem.EncodingType.Base64 });
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'สร้างใบเสร็จไม่สำเร็จ');
    } finally {
      setBusy('');
    }
  }

  const showSellerSlip = isSeller && order.payoutSlipUrl;
  const showBuyerSlip = isBuyer && order.buyerRefundSlipUrl;
  if (!showSellerSlip && !showBuyerSlip && visible.length === 0 && !error) return null;

  return (
    <View style={styles.box}>
      <Text style={styles.title}>สลิปและใบเสร็จ</Text>
      {error ? <Text style={styles.meta}>{error}</Text> : null}
      {showSellerSlip ? (
        <View>
          <Text style={styles.meta}>สลิปโอนเงินคืนผู้ขาย</Text>
          <Image source={{ uri: order.payoutSlipUrl ?? '' }} style={styles.photo} />
        </View>
      ) : null}
      {showBuyerSlip ? (
        <View>
          <Text style={styles.meta}>สลิปคืนเงินผู้ซื้อ</Text>
          <Image source={{ uri: order.buyerRefundSlipUrl ?? '' }} style={styles.photo} />
        </View>
      ) : null}
      {visible.map((receipt) => (
        <QuietButton
          key={receipt.number}
          label={busy === receipt.number ? 'กำลังสร้าง PDF…' : `ใบเสร็จ ${receipt.number}`}
          onPress={() => void savePdf(receipt)}
          busy={busy === receipt.number}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: space.md },
  title: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 14 },
  photo: { borderRadius: 12, height: 180, width: '100%' },
});
