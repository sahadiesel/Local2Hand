import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Receipt } from '@local2hand/shared';

const KIND_LABEL: Record<string, string> = {
  SELLER_COMMISSION: 'ใบเสร็จค่าคอมมิชชัน',
  BUYER_DELIVERY: 'ใบเสร็จค่าจัดส่ง',
  SELLER_RETURN_DELIVERY: 'ใบเสร็จค่าส่งคืนสินค้า',
  ORDER_SUMMARY: 'สรุปรายการสั่งซื้อ',
};

const fontAsset = require('../../assets/fonts/NotoSansThai-Regular.ttf');

function bytesFromBase64(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function loadThaiFont(): Promise<Uint8Array> {
  const asset = Asset.fromModule(fontAsset);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return bytesFromBase64(base64);
}

export async function renderReceiptPdf(fontBytes: Uint8Array, receipt: Receipt): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const page = pdf.addPage([595.28, 841.89]);
  const maxWidth = 500;
  let y = 790;
  const draw = (text: string, size: number) => {
    let line = '';
    for (const char of text) {
      const next = line + char;
      if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
        page.drawText(line, { x: 48, y, size, font, color: rgb(0.1, 0.16, 0.12) });
        y -= size + 6;
        line = char;
      } else {
        line = next;
      }
    }
    page.drawText(line, { x: 48, y, size, font, color: rgb(0.1, 0.16, 0.12) });
    y -= size + 8;
  };
  const issuer = receipt.issuerSnapshot;
  draw(issuer.name || 'Local2Hand', 22);
  if (issuer.address) draw(issuer.address, 12);
  if (issuer.phone) draw(`โทร ${issuer.phone}`, 12);
  if (issuer.taxId) draw(`เลขประจำตัวผู้เสียภาษี ${issuer.taxId}`, 12);
  y -= 6;
  draw(KIND_LABEL[receipt.kind] ?? receipt.kind, 16);
  draw(`เลขที่ ${receipt.number}`, 12);
  draw(`ออเดอร์ ${receipt.orderId}`, 12);
  y -= 4;
  for (const line of receipt.lines) draw(`${line.label}  ${line.amount.toFixed(2)} บาท`, 13);
  y -= 4;
  draw(`รวม ${receipt.total.toFixed(2)} บาท`, 16);
  if (issuer.footerNote) {
    y -= 6;
    draw(issuer.footerNote, 12);
  }
  return pdf.save();
}
