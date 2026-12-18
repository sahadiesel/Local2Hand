import * as ImageManipulator from 'expo-image-manipulator';
import { MEDIA_MAX_EDGE_PX, SLIP_IMAGE_MAX_BYTES, STANDARD_IMAGE_MAX_BYTES } from '@local2hand/shared';

export { SLIP_IMAGE_MAX_BYTES, STANDARD_IMAGE_MAX_BYTES };

/** React Native's fetch().blob() can upload an empty body. XHR returns the real file bytes. */
export function uriToBlob(uri: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => {
      const blob = xhr.response as Blob | null;
      if (blob && blob.size > 0) resolve(blob);
      else reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
    };
    xhr.onerror = () => reject(new Error('อ่านไฟล์รูปไม่สำเร็จ'));
    xhr.responseType = 'blob';
    xhr.open('GET', uri, true);
    xhr.send();
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('อ่านรูปไม่สำเร็จ'));
    reader.onloadend = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const marker = 'base64,';
      const index = value.indexOf(marker);
      if (index < 0) {
        reject(new Error('อ่านรูปไม่สำเร็จ'));
        return;
      }
      resolve(value.slice(index + marker.length));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Resize to at most 1,280 px wide and step JPEG quality down until the file
 * is under `maxBytes`. Throws a clear message when it still does not fit.
 */
export async function compressImageToLimit(uri: string, maxBytes: number): Promise<{ uri: string; blob: Blob }> {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error('เกณฑ์ขนาดรูปไม่ถูกต้อง');
  let width = MEDIA_MAX_EDGE_PX;
  let compress = 0.8;
  let current = uri;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const result = await ImageManipulator.manipulateAsync(
      current,
      [{ resize: { width } }],
      { compress, format: ImageManipulator.SaveFormat.JPEG },
    );
    const blob = await uriToBlob(result.uri);
    if (blob.size > 0 && blob.size <= maxBytes) return { uri: result.uri, blob };
    width = Math.max(640, Math.round(width * 0.85));
    compress = Math.max(0.4, Number((compress - 0.1).toFixed(2)));
    current = result.uri;
  }
  const limitKb = Math.round(maxBytes / 1024);
  throw new Error(`รูปยังใหญ่เกิน ${limitKb} KB หลังย่อแล้ว ลองเลือกรูปที่เล็กลง`);
}
