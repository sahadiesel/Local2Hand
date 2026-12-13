import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  collectionNames,
  decodeGeohash,
  haversineKm,
  isGeoPoint,
  type ItemCondition,
  type Product,
} from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { Choice } from '../components/ui';
import { requireDb } from '../firebase/client';
import { CONDITION_LABEL, PRODUCT_CATEGORIES, baht, formatDistanceKm } from '../lib/catalog';
import { colors, space } from '../theme';
import type { FeedStackParamList } from '../navigation/types';

type Row = Product & { id: string };

function readProduct(id: string, data: Record<string, unknown>): Row | null {
  if (data.status !== 'ACTIVE' || typeof data.title !== 'string' || typeof data.price !== 'number') return null;
  return { id, ...(data as unknown as Product) };
}

export function FeedScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<FeedStackParamList>>();
  const { privateProfile } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('ทั้งหมด');
  const [condition, setCondition] = useState<'ทั้งหมด' | ItemCondition>('ทั้งหมด');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');

  useEffect(() => {
    const feed = query(collection(requireDb(), collectionNames.products), where('status', '==', 'ACTIVE'));
    return onSnapshot(
      feed,
      (snap) => {
        setRows(snap.docs.flatMap((item) => {
          const row = readProduct(item.id, item.data());
          return row ? [row] : [];
        }));
        setLoading(false);
      },
      () => {
        setError('โหลดฟีดไม่สำเร็จ');
        setLoading(false);
      },
    );
  }, []);

  const visible = useMemo(() => {
    const min = minPrice.trim() === '' ? null : Number(minPrice);
    const max = maxPrice.trim() === '' ? null : Number(maxPrice);
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (category !== 'ทั้งหมด' && row.category !== category) return false;
      if (condition !== 'ทั้งหมด' && row.condition !== condition) return false;
      if (needle && !row.title.toLowerCase().includes(needle)) return false;
      if (min !== null && Number.isFinite(min) && row.price < min) return false;
      if (max !== null && Number.isFinite(max) && row.price > max) return false;
      return true;
    });
  }, [rows, category, condition, search, minPrice, maxPrice]);

  const origin = isGeoPoint(privateProfile?.location) ? privateProfile.location : null;

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={visible}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={
        <View style={styles.filters}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="ค้นหาชื่อสินค้า"
            placeholderTextColor={colors.muted}
            style={styles.search}
          />
          <View style={styles.row}>
            <Choice label="ทั้งหมด" selected={category === 'ทั้งหมด'} onPress={() => setCategory('ทั้งหมด')} />
            {PRODUCT_CATEGORIES.map((item) => (
              <Choice key={item} label={item} selected={category === item} onPress={() => setCategory(item)} />
            ))}
          </View>
          <View style={styles.row}>
            <Choice label="ทุกสภาพ" selected={condition === 'ทั้งหมด'} onPress={() => setCondition('ทั้งหมด')} />
            <Choice label="มือหนึ่ง" selected={condition === 'NEW'} onPress={() => setCondition('NEW')} />
            <Choice label="มือสอง" selected={condition === 'USED'} onPress={() => setCondition('USED')} />
          </View>
          <View style={styles.priceRow}>
            <TextInput value={minPrice} onChangeText={setMinPrice} keyboardType="number-pad" placeholder="ราคาต่ำสุด" placeholderTextColor={colors.muted} style={styles.price} />
            <TextInput value={maxPrice} onChangeText={setMaxPrice} keyboardType="number-pad" placeholder="ราคาสูงสุด" placeholderTextColor={colors.muted} style={styles.price} />
          </View>
          {loading ? <ActivityIndicator color={colors.green} /> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      }
      ListEmptyComponent={loading ? undefined : <Text style={styles.empty}>ยังไม่มีสินค้าในฟีด ลองปิดตัวกรอง หรือให้ผู้ขายเปิดสถานะ ACTIVE</Text>}
      renderItem={({ item }) => {
        let distance = '';
        if (origin && item.approxGeoHash) {
          try {
            const center = decodeGeohash(item.approxGeoHash);
            if (isGeoPoint(center)) distance = formatDistanceKm(haversineKm(origin, center));
          } catch {
            distance = '';
          }
        }
        return (
          <Pressable style={styles.card} onPress={() => navigation.navigate('ProductDetail', { productId: item.id })}>
            <Text style={styles.title}>{item.title}</Text>
            <Text style={styles.priceText}>{baht(item.price)}</Text>
            <Text style={styles.meta}>{CONDITION_LABEL[item.condition] ?? item.condition} · {item.category}</Text>
            <Text style={styles.meta}>
              {distance ? `${distance} · ` : ''}{item.approxAreaText || 'ในพื้นที่ให้บริการ'}
            </Text>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { backgroundColor: colors.bg },
  content: { gap: 12, padding: space.md, paddingBottom: 32 },
  filters: { gap: 10, marginBottom: 8 },
  search: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  priceRow: { flexDirection: 'row', gap: 8 },
  price: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 4, padding: space.md },
  title: { color: colors.ink, fontSize: 18, fontWeight: '700' },
  priceText: { color: colors.greenDark, fontSize: 16, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 14 },
  empty: { color: colors.muted, lineHeight: 22, paddingVertical: 24 },
  error: { color: colors.danger },
});
