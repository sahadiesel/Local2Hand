import React, { useEffect, useState } from 'react';
import { Alert, Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRoute, type RouteProp } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  SUPPORT_ATTACHMENT_MAX,
  SUPPORT_CATEGORY_LABEL,
  SUPPORT_STATUS_LABEL,
  collectionNames,
  readSupportTicket,
  type SupportCategory,
  type SupportTicket,
} from '@local2hand/shared';
import { useAuth } from '../auth/AuthContext';
import { Choice, Field, Notice, PrimaryButton, QuietButton } from '../components/ui';
import { callableMessage, functions, requireDb, storage } from '../firebase/client';
import { compressImageToLimit, STANDARD_IMAGE_MAX_BYTES } from '../lib/images';
import { useBusinessRules } from '../lib/businessRules';
import type { SupportParams } from '../navigation/types';
import { colors, space } from '../theme';

type Proof = { uri: string; blob: Blob };
type TicketRow = SupportTicket & { id: string };
type SupportRoute = { Support: SupportParams };

const CATEGORIES: SupportCategory[] = ['GENERAL', 'ORDER_PAYMENT', 'EV_DELIVERY', 'APP_ISSUE'];

function newTicketId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let index = 0; index < 20; index += 1) {
    id += alphabet[Math.floor(Math.random() * alphabet.length)] ?? 'a';
  }
  return id;
}

function whenText(iso: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
}

export function SupportScreen() {
  const route = useRoute<RouteProp<SupportRoute, 'Support'>>();
  const presetOrderId = route.params?.orderId?.trim() ?? '';
  const { user } = useAuth();
  const rules = useBusinessRules();
  const contact = rules.platformContact;
  const [category, setCategory] = useState<SupportCategory>(presetOrderId ? 'ORDER_PAYMENT' : 'GENERAL');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return undefined;
    const mine = query(collection(requireDb(), collectionNames.supportTickets), where('uid', '==', user.uid));
    return onSnapshot(mine, (snap) => {
      const next = snap.docs.flatMap((item) => {
        const row = readSupportTicket(item.data());
        return row ? [{ ...row, id: item.id }] : [];
      });
      next.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      setTickets(next);
    }, (cause) => setError(callableMessage(cause)));
  }, [user]);

  const phone = contact.phone.trim();
  const lineUrl = contact.lineOaUrl.startsWith('https://') ? contact.lineOaUrl : '';

  async function openLink(url: string, failure: string) {
    try {
      await Linking.openURL(url);
    } catch (cause) {
      Alert.alert(failure, cause instanceof Error ? cause.message : 'ลองอีกครั้ง');
    }
  }

  async function addProof(camera: boolean) {
    if (proofs.length >= SUPPORT_ATTACHMENT_MAX) {
      Alert.alert('รูปครบแล้ว', 'แนบได้ไม่เกิน 2 รูป');
      return;
    }
    const permission = camera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('ไม่ได้รับอนุญาต', camera ? 'เปิดสิทธิ์กล้องก่อนถ่ายรูป' : 'เปิดสิทธิ์คลังภาพก่อนเลือกรูป');
      return;
    }
    const picked = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (picked.canceled || !picked.assets[0]) return;
    try {
      const compressed = await compressImageToLimit(picked.assets[0].uri, STANDARD_IMAGE_MAX_BYTES);
      setProofs((current) => [...current, compressed].slice(0, SUPPORT_ATTACHMENT_MAX));
    } catch (cause) {
      Alert.alert('ย่อรูปไม่สำเร็จ', cause instanceof Error ? cause.message : 'ลองเลือกรูปอื่น');
    }
  }

  async function submit() {
    if (!functions || !user) return;
    const title = subject.trim();
    const body = message.trim();
    if (title.length < 2 || title.length > 120) {
      Alert.alert('หัวข้อไม่ครบ', 'หัวข้อต้องมี 2 ถึง 120 ตัวอักษร');
      return;
    }
    if (body.length < 5 || body.length > 1000) {
      Alert.alert('ข้อความไม่ครบ', 'ข้อความต้องมี 5 ถึง 1000 ตัวอักษร');
      return;
    }
    if (proofs.length > 0 && !storage) {
      setError('ยังไม่ได้ตั้งค่า Firebase');
      return;
    }
    setBusy(true);
    setError('');
    const ticketId = newTicketId();
    try {
      const attachmentUrls: string[] = [];
      for (let index = 0; index < proofs.length; index += 1) {
        const proof = proofs[index];
        if (!proof || !storage) continue;
        const file = ref(storage, `support_attachments/${ticketId}/${Date.now()}-${index}.jpg`);
        await uploadBytes(file, proof.blob, { contentType: 'image/jpeg' });
        attachmentUrls.push(await getDownloadURL(file));
      }
      const call = httpsCallable(functions, 'createSupportTicket');
      await call({
        ticketId,
        category,
        orderId: presetOrderId || null,
        subject: title,
        message: body,
        attachmentUrls,
      });
      setSubject('');
      setMessage('');
      setProofs([]);
      Alert.alert('ส่งเรื่องแล้ว', 'ดูสถานะและคำตอบจากแอดมินได้ในประวัติด้านล่าง');
    } catch (cause) {
      setError(callableMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>ติดต่อ Local2Hand</Text>
      {contact.supportHours ? <Notice tone="ok" text={`เวลาทำการ ${contact.supportHours}`} /> : null}
      {contact.lineOaId ? <Text style={styles.meta}>LINE OA {contact.lineOaId}</Text> : null}
      {!phone && !lineUrl ? <Notice tone="warn" text="ยังไม่ได้ตั้งเบอร์โทรหรือลิงก์ LINE ส่งข้อความด้านล่างได้ตามปกติ" /> : null}
      <View style={styles.row}>
        {phone ? (
          <PrimaryButton label="โทรออกด่วน" onPress={() => void openLink(`tel:${phone.replace(/[^\d+]/g, '')}`, 'โทรออกไม่ได้')} />
        ) : null}
        {lineUrl ? <QuietButton label="เปิด LINE OA" onPress={() => void openLink(lineUrl, 'เปิด LINE ไม่ได้')} /> : null}
      </View>
      {presetOrderId ? <Notice tone="warn" text={`เรื่องนี้ผูกกับออเดอร์ ${presetOrderId}`} /> : null}
      {error ? <Notice tone="danger" text={error} /> : null}
      <Text style={styles.section}>ส่งข้อความแจ้งปัญหา</Text>
      <View style={styles.filters}>
        {CATEGORIES.map((item) => (
          <Choice key={item} label={SUPPORT_CATEGORY_LABEL[item]} selected={category === item} onPress={() => setCategory(item)} />
        ))}
      </View>
      <Field label="หัวข้อ" value={subject} onChangeText={setSubject} placeholder="สรุปปัญหาสั้นๆ" />
      <Field
        label="ข้อความ"
        value={message}
        onChangeText={setMessage}
        placeholder="รายละเอียดที่ต้องการให้ทีมงานช่วย"
        multiline
        style={styles.message}
      />
      <Text style={styles.meta}>รูปแนบ {proofs.length}/2 บีบอัดไม่เกิน 500 KB</Text>
      <View style={styles.row}>
        <QuietButton label="ถ่ายรูป" onPress={() => void addProof(true)} />
        <QuietButton label="เลือกรูป" onPress={() => void addProof(false)} />
      </View>
      {proofs.map((proof) => <Image key={proof.uri} source={{ uri: proof.uri }} style={styles.photo} />)}
      {proofs.length > 0 ? <QuietButton label="ล้างรูปที่เลือก" onPress={() => setProofs([])} /> : null}
      <PrimaryButton label="ส่งข้อความถึงแพลตฟอร์ม" onPress={() => void submit()} busy={busy} />

      <Text style={styles.section}>ประวัติเรื่องที่แจ้ง</Text>
      {tickets.length === 0 ? <Text style={styles.meta}>ยังไม่เคยแจ้งเรื่อง</Text> : null}
      {tickets.map((ticket) => (
        <View key={ticket.id} style={styles.card}>
          <Text style={styles.cardTitle}>{ticket.subject}</Text>
          <Text style={styles.meta}>{SUPPORT_CATEGORY_LABEL[ticket.category]} · {whenText(ticket.createdAt)}</Text>
          <Notice
            tone={ticket.status === 'RESOLVED' ? 'ok' : 'warn'}
            text={`${SUPPORT_STATUS_LABEL[ticket.status]}${ticket.orderId ? ` · ออเดอร์ ${ticket.orderId}` : ''}`}
          />
          <Text style={styles.body}>{ticket.message}</Text>
          {ticket.attachmentUrls.map((url) => <Image key={url} source={{ uri: url }} style={styles.photo} />)}
          {ticket.adminReply ? <Notice tone="ok" text={`คำตอบจากแอดมิน: ${ticket.adminReply}`} /> : null}
          {ticket.repliedAt ? <Text style={styles.meta}>ตอบเมื่อ {whenText(ticket.repliedAt)}</Text> : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg, gap: 12, padding: space.md, paddingBottom: 40 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '800' },
  section: { color: colors.ink, fontSize: 18, fontWeight: '800', marginTop: 8 },
  meta: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  body: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  message: { minHeight: 120, textAlignVertical: 'top' },
  photo: { borderRadius: 12, height: 160, width: '100%' },
  card: { backgroundColor: colors.card, borderRadius: 16, gap: 8, padding: space.md },
  cardTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' },
});
