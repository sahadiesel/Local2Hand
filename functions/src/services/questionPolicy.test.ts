import { describe, expect, it } from 'vitest';
import { canSellerReply, reviewPublicMessage } from './questionPolicy';

describe('reviewPublicMessage', () => {
  it('accepts an ordinary question, including the word โทรทัศน์', () => {
    expect(reviewPublicMessage('สินค้านี้ยังมีอยู่ไหม').ok).toBe(true);
    expect(reviewPublicMessage('ทีวี โทรทัศน์ 32 นิ้ว ใช้ดีไหม').ok).toBe(true);
  });

  it('rejects phone numbers and off-platform contact', () => {
    expect(reviewPublicMessage('โทร 081-234-5678').reason).toBe('thai_phone');
    expect(reviewPublicMessage('ทักไลน์ @shopname').reason).toBe('off_platform');
    expect(reviewPublicMessage('add line').reason).toBe('off_platform');
    expect(reviewPublicMessage('  ').reason).toBe('empty');
  });
});

describe('canSellerReply', () => {
  it('allows only the product owner', () => {
    expect(canSellerReply('seller-1', 'seller-1')).toBe(true);
    expect(canSellerReply('seller-1', 'buyer-2')).toBe(false);
    expect(canSellerReply('', 'seller-1')).toBe(false);
    expect(canSellerReply(undefined, 'seller-1')).toBe(false);
  });
});
