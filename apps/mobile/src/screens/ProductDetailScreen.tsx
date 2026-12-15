import React, { useEffect, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { inspectDisplayName, inspectText, type Product, type ProductQuestion } from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { SellerTrust } from '../components/SellerTrust';
import { Notice, PrimaryButton } from '../components/ui';
import { useSellerStats } from '../lib/sellerStats';
import { callableMessage, functions, requireDb } from '../firebase/client';
import { CONDITION_LABEL, SIZE_LABEL, baht } from '../lib/catalog';
import { colors, space } from '../theme';
import type { FeedStackParamList } from '../navigation/types';

type QuestionRow = ProductQuestion & { id: string };

function contactHint(text: string): string | null {
  const inspection = inspectText(text);
  if (inspection.allowed) return null;
  if (inspection.reasons.includes('thai_phone')) return 'ห้ามใส่เบอร์โทรในข้อความ';
  return 'ห้ามชวนติดต่อนอกแอป เช่น ไลน์ หรือโทร';
}

export function ProductDetailScreen() {
  const route = useRoute<RouteProp<FeedStackParamList, 'ProductDetail'>>();
  const navigation = useNavigation<NativeStackNavigationProp<FeedStackParamList>>();
  const { user, profile } = useAuth();
  const [product, setProduct] = useState<(Product & { id: string }) | null>(null);
  const [questions, setQuestions] = useState<QuestionRow[]>([]);
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState('');
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ref = doc(requireDb(), 'products', route.params.productId);
    return onSnapshot(ref, (snap) => {
      if (!snap.exists()) {
        setProduct(null);
        return;
      }
      setProduct({ id: snap.id, ...(snap.data() as Product) });
    });
  }, [route.params.productId]);

  useEffect(() => {
    const questionsRef = collection(requireDb(), 'products', route.params.productId, 'questions');
    return onSnapshot(questionsRef, (snap) => {
      setQuestions(snap.docs.map((item) => ({ id: item.id, ...(item.data() as ProductQuestion) })));
    });
  }, [route.params.productId]);

  const isSeller = Boolean(user && product && product.sellerId === user.uid);
  const needsDisplayName = inspectDisplayName(profile?.displayName ?? '') !== null;
  const sellerStats = useSellerStats(product ? [product.sellerId] : []);
  const questionWarning = contactHint(question);
  const replyWarning = contactHint(reply);

  async function ask() {
    if (!functions) return;
    if (inspectDisplayName(profile?.displayName ?? '')) {
      Alert.alert('ยังไม่มีชื่อที่แสดงผล', 'ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนส่งคำถาม');
      return;
    }
    if (questionWarning) {
      Alert.alert('ส่งไม่ได้', questionWarning);
      return;
    }
    setBusy(true);
    try {
      const call = httpsCallable(functions, 'submitProductQuestion');
      await call({ productId: route.params.productId, text: question.trim() });
      setQuestion('');
    } catch (error) {
      Alert.alert('ส่งคำถามไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(questionId: string) {
    if (!functions) return;
    if (inspectDisplayName(profile?.displayName ?? '')) {
      Alert.alert('ยังไม่มีชื่อที่แสดงผล', 'ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนตอบคำถาม');
      return;
    }
    if (replyWarning) {
      Alert.alert('ตอบไม่ได้', replyWarning);
      return;
    }
    setBusy(true);
    try {
      const call = httpsCallable(functions, 'replyProductQuestion');
      await call({ productId: route.params.productId, questionId, text: reply.trim() });
      setReply('');
      setReplyingTo(null);
    } catch (error) {
      Alert.alert('ตอบไม่สำเร็จ', callableMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (!product) {
    return <View style={styles.page}><Text style={styles.muted}>ไม่พบสินค้า</Text></View>;
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {product.photoUrls[0] ? <Image source={{ uri: product.photoUrls[0] }} style={styles.hero} /> : null}
      <Text style={styles.title}>{product.title}</Text>
      <Text style={styles.price}>{baht(product.price)}</Text>
      <SellerTrust stats={sellerStats[product.sellerId]} />
      <Text style={styles.meta}>
        {CONDITION_LABEL[product.condition]} · {SIZE_LABEL[product.size]} · {product.category}
      </Text>
      <Text style={styles.meta}>{product.approxAreaText || 'ในพื้นที่ให้บริการ'}</Text>
      <Text style={styles.body}>{product.description}</Text>
      <Notice tone="ok" text="ไม่แสดงเบอร์โทร ที่อยู่จริง หรือบัญชีผู้ขาย" />
      <View style={styles.photos}>
        {product.photoUrls.slice(1).map((uri) => (
          <Image key={uri} source={{ uri }} style={styles.thumb} />
        ))}
      </View>
      {product.status !== 'ACTIVE' ? (
        <Notice
          tone="warn"
          text={product.status === 'RESERVED' ? 'สินค้านี้ถูกล็อกเพื่อรอชำระเงิน' : product.status === 'SOLD' ? 'สินค้านี้ขายแล้ว' : 'สินค้านี้ยังไม่เปิดขาย'}
        />
      ) : isSeller ? (
        <Notice tone="ok" text="นี่คือสินค้าของคุณ" />
      ) : (
        <PrimaryButton
          label="สั่งซื้อสินค้า"
          onPress={() => navigation.navigate('OrderQuote', { productId: product.id })}
        />
      )}

      <Text style={styles.section}>ถาม-ตอบ</Text>
      {questions.length === 0 ? <Text style={styles.muted}>ยังไม่มีคำถาม</Text> : null}
      {questions.map((item) => (
        <View key={item.id} style={styles.qa}>
          <Text style={styles.question}>{item.question}</Text>
          <Text style={styles.answer}>{item.answer ? `ผู้ขาย: ${item.answer}` : 'รอผู้ขายตอบ'}</Text>
          {isSeller && !item.answer ? (
            <PrimaryButton label="ตอบคำถามนี้" onPress={() => setReplyingTo(item.id)} />
          ) : null}
          {isSeller && replyingTo === item.id ? (
            <View style={styles.askBox}>
              <TextInput
                value={reply}
                onChangeText={setReply}
                placeholder="คำตอบ"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
              {needsDisplayName ? <Notice tone="warn" text="ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนตอบคำถาม" /> : null}
              {replyWarning ? <Notice tone="danger" text={replyWarning} /> : null}
              <PrimaryButton label="ส่งคำตอบ" onPress={() => sendReply(item.id)} busy={busy} disabled={Boolean(replyWarning)} />
            </View>
          ) : null}
        </View>
      ))}

      {isSeller ? null : (
        <View style={styles.askBox}>
          <Text style={styles.section}>ถามผู้ขาย</Text>
          {needsDisplayName ? <Notice tone="warn" text="ไปกรอกชื่อที่แสดงผลในหน้าโปรไฟล์ก่อนส่งคำถาม" /> : null}
          <TextInput
            value={question}
            onChangeText={setQuestion}
            placeholder="พิมพ์คำถามในแอป ไม่ใส่เบอร์หรือไลน์"
            placeholderTextColor={colors.muted}
            style={styles.input}
            multiline
          />
          {questionWarning ? <Notice tone="danger" text={questionWarning} /> : null}
          <PrimaryButton label="ส่งคำถาม" onPress={ask} busy={busy} disabled={Boolean(questionWarning) || question.trim().length < 2} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 10, padding: space.md, paddingBottom: 40 },
  hero: { backgroundColor: colors.line, borderRadius: 16, height: 220, width: '100%' },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  price: { color: colors.greenDark, fontSize: 20, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 14 },
  body: { color: colors.ink, fontSize: 16, lineHeight: 24 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { borderRadius: 12, height: 84, width: 84 },
  section: { color: colors.ink, fontSize: 18, fontWeight: '700', marginTop: 8 },
  muted: { color: colors.muted },
  qa: { backgroundColor: colors.card, borderRadius: 14, gap: 8, padding: 12 },
  question: { color: colors.ink, fontSize: 16 },
  answer: { color: colors.muted, fontSize: 15 },
  askBox: { gap: 8 },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.line,
    borderRadius: 12,
    borderWidth: 1,
    color: colors.ink,
    minHeight: 48,
    padding: 12,
  },
});
