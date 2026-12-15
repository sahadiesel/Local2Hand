import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { claimRatePercent, type SellerStats } from '@local2hand/shared';
import { colors } from '../theme';

export function SellerTrust({ stats }: { stats: SellerStats | null | undefined }) {
  if (!stats || (stats.completedSalesCount === 0 && stats.reviewCount === 0 && stats.claimCount === 0)) {
    return <Text style={styles.line}>ผู้ขายใหม่</Text>;
  }
  const stars = stats.reviewCount > 0 ? stats.averageRating.toFixed(1) : '—';
  return (
    <Text style={styles.line}>
      ★ {stars} · ขายสำเร็จ {stats.completedSalesCount} · เคลม {claimRatePercent(stats)}%
    </Text>
  );
}

const styles = StyleSheet.create({
  line: { color: colors.greenDark, fontSize: 13, fontWeight: '700' },
});
