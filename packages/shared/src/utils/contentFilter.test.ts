import { describe, expect, it } from 'vitest';
import { displayNameIssueText, inspectDisplayName, inspectText } from './contentFilter';

describe('inspectText', () => {
  it('allows an ordinary listing, including the word โทรทัศน์', () => {
    const fan = inspectText('พัดลม Hatari 16 นิ้ว สภาพดี ราคา 1500 บาท');
    const tv = inspectText('ทีวี โทรทัศน์ 32 นิ้ว ใช้งานได้');
    const email = inspectText('ติดต่อในแอป support@local2hand.test');
    expect(fan.allowed).toBe(true);
    expect(tv.allowed).toBe(true);
    expect(email.allowed).toBe(true);
    expect(inspectText('baseline measurement 10 cm').allowed).toBe(true);
  });

  it('blocks Thai phone numbers with spaces, hyphens, and a +66 prefix', () => {
    expect(inspectText('โทรได้ที่ 0812345678').phones).toEqual(['0812345678']);
    expect(inspectText('เบอร์ 081-234-5678').phones).toEqual(['0812345678']);
    expect(inspectText('เบอร์ 081 234 5678').phones).toEqual(['0812345678']);
    expect(inspectText('เบอร์ 081–234–5678').phones).toEqual(['0812345678']);
    expect(inspectText('กรุงเทพ 02-123-4567').phones).toEqual(['021234567']);
    expect(inspectText('ต่างประเทศ +66 81 234 5678').phones).toEqual(['0812345678']);
    expect(inspectText('รหัส 12345678').allowed).toBe(true);
    expect(inspectText('รหัส 08123456789').phones).toEqual([]);
  });

  it('blocks line, ไลน์, @id, and โทร solicitation', () => {
    expect(inspectText('ทักไลน์ @shopname').reasons).toContain('off_platform');
    expect(inspectText('add line id').reasons).toEqual(['off_platform']);
    expect(inspectText('LINE me').reasons).toEqual(['off_platform']);
    expect(inspectText('โทรมาหน่อย').reasons).toEqual(['off_platform']);
    expect(inspectText('เบอร์โทรศัพท์ในแอป').reasons).toEqual(['off_platform']);
  });
});

describe('inspectDisplayName', () => {
  it('rejects a blank or one-character name and contact text', () => {
    expect(inspectDisplayName('  ')).toBe('empty');
    expect(inspectDisplayName('ก')).toBe('short');
    expect(inspectDisplayName('สมชาย')).toBeNull();
    expect(inspectDisplayName('0812345678')).toBe('thai_phone');
    expect(inspectDisplayName('ไลน์ฉัน')).toBe('off_platform');
    expect(displayNameIssueText('short')).toContain('2');
  });
});
