import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { BranchLocator } from '@local2hand/shared';
import { colors, space } from '../theme';

export function BranchSelect({
  branches,
  value,
  onChange,
}: {
  branches: BranchLocator[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = branches.find((branch) => branch.id === value);
  return (
    <View style={styles.wrap}>
      <Pressable accessibilityRole="button" style={styles.box} onPress={() => setOpen((current) => !current)}>
        <Text style={styles.value}>{selected ? selected.name : 'เลือกสาขา'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.greenDark} />
      </Pressable>
      {open ? branches.map((branch) => (
        <Pressable
          key={branch.id}
          style={styles.item}
          onPress={() => {
            onChange(branch.id);
            setOpen(false);
          }}
        >
          <Text style={[styles.itemText, branch.id === value && styles.on]}>{branch.name}</Text>
        </Pressable>
      )) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  box: {
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingHorizontal: space.md,
  },
  value: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  item: { paddingHorizontal: space.md, paddingVertical: 10 },
  itemText: { color: colors.ink, fontSize: 16 },
  on: { color: colors.greenDark, fontWeight: '700' },
});
