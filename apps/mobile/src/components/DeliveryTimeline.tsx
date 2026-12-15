import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DELIVERY_STEPS, deliveryStepIndex } from '@local2hand/shared';
import { colors } from '../theme';

export function DeliveryTimeline({ status }: { status: string }) {
  const current = deliveryStepIndex(status);
  if (current < 0) return null;
  return (
    <View style={styles.wrap}>
      {DELIVERY_STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <View key={step.key} style={styles.step}>
            <View style={[styles.dot, done || active ? styles.dotOn : null, active ? styles.dotCurrent : null]} />
            <Text style={[styles.label, active ? styles.labelCurrent : null]}>{step.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  step: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  dot: { backgroundColor: colors.line, borderRadius: 7, height: 14, width: 14 },
  dotOn: { backgroundColor: colors.green },
  dotCurrent: { borderColor: colors.greenDark, borderWidth: 3 },
  label: { color: colors.muted, fontSize: 14 },
  labelCurrent: { color: colors.ink, fontWeight: '800' },
});
