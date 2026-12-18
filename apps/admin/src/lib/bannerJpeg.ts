import { LOGIN_BANNER_WIDTH_OVER_HEIGHT, STANDARD_IMAGE_MAX_BYTES, type BannerSourceRect } from '@local2hand/shared';

/** Draw the framed region to a JPEG no larger than 500 KB. */
export async function bannerFrameToJpeg(image: CanvasImageSource, source: BannerSourceRect, maxBytes = STANDARD_IMAGE_MAX_BYTES): Promise<Blob> {
  let width = 1280;
  let quality = 0.86;
  let lastKb = 0;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const height = Math.max(1, Math.round(width / LOGIN_BANNER_WIDTH_OVER_HEIGHT));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('วาดรูปแบนเนอร์ไม่สำเร็จ');
    context.drawImage(image, source.x, source.y, source.width, source.height, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size === 0) throw new Error('บีบอัดรูปแบนเนอร์ไม่สำเร็จ');
    lastKb = Math.round(blob.size / 1024);
    if (blob.size <= maxBytes) return blob;
    width = Math.max(640, Math.round(width * 0.85));
    quality = Math.max(0.45, Number((quality - 0.08).toFixed(2)));
  }
  throw new Error(`รูปยังใหญ่เกิน 500 KB (เหลือ ${lastKb} KB)`);
}
