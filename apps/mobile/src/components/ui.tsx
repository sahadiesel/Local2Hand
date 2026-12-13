import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { colors, space } from '../theme';

export function Field({
  label,
  style,
  ...input
}: { label: string } & TextInputProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} style={[styles.input, style]} {...input} />
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={off}
      style={[styles.button, off && styles.buttonOff]}
    >
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{label}</Text>}
    </Pressable>
  );
}

export function QuietButton({
  label,
  onPress,
  disabled,
  busy,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={off}
      style={[styles.quiet, off && styles.buttonOff]}
    >
      {busy ? <ActivityIndicator color={colors.greenDark} /> : <Text style={styles.quietText}>{label}</Text>}
    </Pressable>
  );
}

export function Choice({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.choice, selected && styles.choiceOn]}>
      <Text style={[styles.choiceText, selected && styles.choiceTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function Notice({ tone, text }: { tone: 'danger' | 'warn' | 'ok'; text: string }) {
  const toneStyle = tone === 'danger' ? styles.danger : tone === 'warn' ? styles.warn : styles.ok;
  const textStyle = tone === 'danger' ? styles.dangerText : tone === 'warn' ? styles.warnText : styles.okText;
  return (
    <View style={[styles.notice, toneStyle]}>
      <Text style={textStyle}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  label: { color: colors.ink, fontSize: 14, fontWeight: '600' },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  button: {
    alignItems: 'center',
    backgroundColor: colors.green,
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: space.md,
  },
  buttonOff: { opacity: 0.45 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  quiet: {
    alignItems: 'center',
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: space.md,
  },
  quietText: { color: colors.ink, fontSize: 16, fontWeight: '700' },
  choice: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  choiceOn: { backgroundColor: colors.greenSoft, borderColor: colors.green },
  choiceText: { color: colors.ink, fontSize: 14 },
  choiceTextOn: { color: colors.greenDark, fontWeight: '700' },
  notice: { borderRadius: 12, padding: 12 },
  danger: { backgroundColor: colors.dangerSoft },
  warn: { backgroundColor: colors.warnSoft },
  ok: { backgroundColor: colors.greenSoft },
  dangerText: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  warnText: { color: colors.warn, fontSize: 14, lineHeight: 20 },
  okText: { color: colors.greenDark, fontSize: 14, lineHeight: 20 },
});
