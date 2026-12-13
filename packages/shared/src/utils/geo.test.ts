import { describe, expect, it } from 'vitest';
import { HUB_LAT, HUB_LNG, businessRules } from '../config/businessRules';
import { haversineKm, isWithinServiceRadius, parseLatLng } from './geo';

describe('haversineKm', () => {
  it('is zero for the same point and symmetric', () => {
    const hub = { lat: HUB_LAT, lng: HUB_LNG };
    const nearby = { lat: HUB_LAT + 0.05, lng: HUB_LNG };
    expect(haversineKm(hub, hub)).toBe(0);
    expect(haversineKm(hub, nearby)).toBeCloseTo(haversineKm(nearby, hub), 6);
  });

  it('rejects non-finite coordinates', () => {
    expect(() => haversineKm({ lat: Number.NaN, lng: 0 }, { lat: 0, lng: 0 })).toThrow();
  });
});

describe('isWithinServiceRadius', () => {
  it('accepts the Hat Yai hub and a point a few kilometres north', () => {
    expect(isWithinServiceRadius(HUB_LAT, HUB_LNG)).toBe(true);
    expect(isWithinServiceRadius(HUB_LAT + 0.05, HUB_LNG)).toBe(true);
  });

  it('rejects Bangkok and a point about 33 km north of the hub', () => {
    expect(isWithinServiceRadius(13.7563, 100.5018)).toBe(false);
    expect(isWithinServiceRadius(HUB_LAT + 0.3, HUB_LNG)).toBe(false);
  });

  it('rejects invalid coordinates', () => {
    expect(isWithinServiceRadius(Number.NaN, HUB_LNG)).toBe(false);
    expect(isWithinServiceRadius(95, HUB_LNG)).toBe(false);
  });

  it('uses a custom hub and radius when rules are passed in', () => {
    expect(isWithinServiceRadius(13.7563, 100.5018, {
      ...businessRules,
      hub: { lat: 13.7563, lng: 100.5018, label: 'Bangkok' },
      serviceRadiusKm: 5,
    })).toBe(true);
  });
});

describe('parseLatLng', () => {
  it('reads a pasted pair, a Google @ pin, and a !3d !4d link', () => {
    expect(parseLatLng('7.0086, 100.4747')).toEqual({ lat: 7.0086, lng: 100.4747 });
    expect(parseLatLng('https://www.google.com/maps/@7.01,100.48,15z')).toEqual({ lat: 7.01, lng: 100.48 });
    expect(parseLatLng('https://maps.google.com/?q=place&ll=!3d6.99!4d100.46')).toEqual({ lat: 6.99, lng: 100.46 });
  });

  it('rejects empty text and coordinates outside the earth', () => {
    expect(parseLatLng('')).toBeNull();
    expect(parseLatLng('หาดใหญ่')).toBeNull();
    expect(parseLatLng('95, 100')).toBeNull();
  });
});
