import { describe, expect, it } from 'vitest';
import { HUB_LAT, HUB_LNG } from '../config/businessRules';
import { decodeGeohash, encodeGeohash } from './geohash';

describe('geohash', () => {
  it('round-trips the Hat Yai hub inside a precision-6 cell', () => {
    const hash = encodeGeohash(HUB_LAT, HUB_LNG, 6);
    expect(hash).toHaveLength(6);
    const center = decodeGeohash(hash);
    expect(Math.abs(center.lat - HUB_LAT)).toBeLessThan(0.03);
    expect(Math.abs(center.lng - HUB_LNG)).toBeLessThan(0.03);
  });

  it('changes when the point moves well outside the cell', () => {
    expect(encodeGeohash(HUB_LAT, HUB_LNG)).not.toBe(encodeGeohash(13.7563, 100.5018));
  });

  it('rejects a bad hash', () => {
    expect(() => decodeGeohash('')).toThrow();
    expect(() => decodeGeohash('iiiiii')).toThrow();
  });
});
