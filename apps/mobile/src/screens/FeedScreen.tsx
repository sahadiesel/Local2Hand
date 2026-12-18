import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  collectionNames,
  decodeGeohash,
  filterBranchCatalog,
  haversineKm,
  isGeoPoint,
  nearestBranchHub,
  OUTSIDE_BRANCH_SERVICE_MESSAGE,
  resolveBranchForLocation,
  type CatalogSort,
  type ItemCondition,
  type Product,
} from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { BranchSelect } from '../components/BranchSelect';
import { Choice, Notice } from '../components/ui';
import { requireDb } from '../firebase/client';
import { useActiveBranches } from '../lib/branches';
import { SellerTrust } from '../components/SellerTrust';
import { CONDITION_LABEL, PRODUCT_CATEGORIES, baht, formatDistanceKm } from '../lib/catalog';
import { useSellerStats } from '../lib/sellerStats';
import { colors, space } from '../theme';
import type { FeedStackParamList } from '../navigation/types';

type Row = Product & { id: string };

function readProduct(id: string, data: Record<string, unknown>): Row | null {
  if (data.status !== 'ACTIVE' || typeof data.title !== 'string' || typeof data.price !== 'number') return null;
  return { id, ...(data as unknown as Product) };
}

export function FeedScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<FeedStackParamList>>();
  const { privateProfile, profile } = useAuth();
  const { branches, ready, error: branchError } = useActiveBranches();
  const [branchId, setBranchId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('ทั้งหมด');
  const [condition, setCondition] = useState<'ทั้งหมด' | ItemCondition>('ทั้งหมด');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState<CatalogSort>('newest');

  useEffect(() => {
    if (!ready) return;
    if (branches.length === 0) {
      setLoading(false);
      setError(branchError || 'ยังไม่มีสาขาที่เปิดให้บริการ');
      return;
    }
    if (branchId && branches.some((branch) => branch.id === branchId)) return;
    const pin = isGeoPoint(privateProfile?.location) ? privateProfile.location : null;
    const nearest = pin ? nearestBranchHub(pin.lat, pin.lng, branches) : null;
    const saved = branches.find((branch) => branch.id === profile?.branchId);
    const headquarters = branches.find((branch) => branch.isHeadquarters) ?? branches[0];
    setError('');
    setBranchId(nearest?.branch.id ?? saved?.id ?? headquarters.id);
  }, [ready, branchError, branchId, branches, privateProfile?.location, profile?.branchId]);

  useEffect(() => {
    if (!branchId) return undefined;
    setLoading(true);
    const feed = query(
      collection(requireDb(), collectionNames.products),
      where('branchId', '==', branchId),
      where('status', '==', 'ACTIVE'),
    );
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
  }, [branchId]);

  const visible = useMemo(() => {
    const min = minPrice.trim() === '' ? null : Number(minPrice);
    const max = maxPrice.trim() === '' ? null : Number(maxPrice);
    const priced = filterBranchCatalog(rows.map((row) => ({
      ...row,
      description: typeof row.description === 'string' ? row.description : '',
      createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
      branchId: row.branchId ?? branchId,
    })), {
      branchId,
      search,
      category,
      minPrice: min !== null && Number.isFinite(min) ? min : null,
      maxPrice: max !== null && Number.isFinite(max) ? max : null,
      sort,
    });
    return priced.filter((row) => condition === 'ทั้งหมด' || row.condition === condition);
  }, [rows, branchId, category, condition, search, minPrice, maxPrice, sort]);
  const sellerStats = useSellerStats(visible.map((row) => row.sellerId));

  const origin = isGeoPoint(privateProfile?.location) ? privateProfile.location : null;
  const branchName = branches.find((branch) => branch.id === branchId)?.name ?? '';
  const outside = Boolean(origin && branches.length > 0 && !resolveBranchForLocation(origin.lat, origin.lng, branches));

  return (
    <FlatList
      style={styles.list}
      contentContainerStyle={styles.content}
      data={visible}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={
        <View style={styles.filters}>
          <Text style={styles.branchTitle}>{branchName ? `สาขา${branchName}` : 'เลือกสาขา'}</Text>
          <BranchSelect branches={branches} value={branchId} onChange={setBranchId} />
          {outside ? <Notice tone="warn" text={OUTSIDE_BRANCH_SERVICE_MESSAGE} /> : null}
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="ค้นหาชื่อหรือรายละเอียดสินค้า"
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
          <View style={styles.row}>
            <Choice label="ใหม่ล่าสุด" selected={sort === 'newest'} onPress={() => setSort('newest')} />
            <Choice label="ราคาต่ำ → สูง" selected={sort === 'price_asc'} onPress={() => setSort('price_asc')} />
            <Choice label="ราคาสูง → ต่ำ" selected={sort === 'price_desc'} onPress={() => setSort('price_desc')} />
          </View>
          <View style={styles.priceRow}>
            <TextInput value={minPrice} onChangeText={setMinPrice} keyboardType="number-pad" placeholder="ราคาต่ำสุด" placeholderTextColor={colors.muted} style={styles.price} />
            <TextInput value={maxPrice} onChangeText={setMaxPrice} keyboardType="number-pad" placeholder="ราคาสูงสุด" placeholderTextColor={colors.muted} style={styles.price} />
          </View>
          {loading ? <ActivityIndicator color={colors.green} /> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </View>
      }
      ListEmptyComponent={loading ? undefined : <Text style={styles.empty}>{branchName ? `ยังไม่มีสินค้าในสาขา${branchName}` : 'ยังไม่มีสินค้าในฟีด'}</Text>}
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
            <SellerTrust stats={sellerStats[item.sellerId]} />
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
  branchTitle: { color: colors.ink, fontSize: 18, fontWeight: '800' },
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
