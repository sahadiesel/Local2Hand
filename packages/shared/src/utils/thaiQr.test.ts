import { describe, expect, it } from 'vitest';
import { buildPromptPayQr, crc16CcittFalse, embedQrAmount, qrCrcIsValid, readQrAmount } from './thaiQr';

const STATIC_QR = '00020101021229370016A0000006770101110113006681234567853037645802TH';

describe('thai QR', () => {
  it('matches the CRC-16/CCITT-FALSE check vector', () => {
    expect(crc16CcittFalse('123456789')).toBe('29B1');
  });

  it('embeds tag 54 and a valid tag 63 checksum', () => {
    const withOneBaht = embedQrAmount(STATIC_QR, 1);
    expect(readQrAmount(withOneBaht)).toBe('1.00');
    expect(withOneBaht.includes('54041.00')).toBe(true);
    expect(qrCrcIsValid(withOneBaht)).toBe(true);

    const withLargeAmount = embedQrAmount(withOneBaht, 100.5);
    expect(readQrAmount(withLargeAmount)).toBe('100.50');
    expect(withLargeAmount.includes('5406100.50')).toBe(true);
    expect(qrCrcIsValid(withLargeAmount)).toBe(true);
    expect(withLargeAmount).not.toBe(withOneBaht);
  });

  it('rejects a truncated payload', () => {
    expect(() => embedQrAmount('0002', 1)).toThrow();
  });

  it('locks a seller net into a PromptPay payload', () => {
    const payload = buildPromptPayQr('0812345678', 720);
    expect(readQrAmount(payload)).toBe('720.00');
    expect(qrCrcIsValid(payload)).toBe(true);
    expect(payload.includes('0066812345678')).toBe(true);
    expect(buildPromptPayQr('1103700123456', 50.5).includes('1103700123456')).toBe(true);
  });
});
