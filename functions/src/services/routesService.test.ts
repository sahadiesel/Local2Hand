import { describe, expect, it } from 'vitest';
import { businessRules, haversineKm, quoteOrder } from '@local2hand/shared';
import {
  computeDrivingDistanceKm,
  estimateDrivingDistance,
  routesMode,
} from './routesService';

const origin = { lat: 7.0086, lng: 100.4747 };
const destination = { lat: 7.08, lng: 100.56 };

describe('driving distance', () => {
  it('uses Haversine × 1.25 when MOCK is set, even if a key is present', async () => {
    const distance = await computeDrivingDistanceKm(origin, destination, {
      ROUTES_API_MODE: 'MOCK',
      GOOGLE_MAPS_SERVER_KEY: 'server-key',
    }, async () => {
      throw new Error('Routes API must not be called in MOCK mode');
    });
    expect(distance.isEstimatedDistance).toBe(true);
    expect(distance.distanceKm).toBeCloseTo(haversineKm(origin, destination) * 1.25, 3);
    expect(Object.keys(distance).sort()).toEqual(['distanceKm', 'isEstimatedDistance']);
  });

  it('falls back to the same estimate when the server key is missing', () => {
    expect(routesMode({ ROUTES_API_MODE: '', GOOGLE_MAPS_SERVER_KEY: '  ' })).toBe('estimate');
    const distance = estimateDrivingDistance(origin, destination);
    expect(distance.isEstimatedDistance).toBe(true);
    expect(distance.distanceKm).toBeGreaterThan(0);
  });

  it('reads computeRoutes DRIVE metres and does not mark that distance as an estimate', async () => {
    let sawDrive = false;
    const distance = await computeDrivingDistanceKm(origin, destination, {
      ROUTES_API_MODE: '',
      GOOGLE_MAPS_SERVER_KEY: 'server-key',
    }, async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { travelMode?: string };
      sawDrive = body.travelMode === 'DRIVE';
      return new Response(JSON.stringify({ routes: [{ distanceMeters: 12500 }] }), { status: 200 });
    });
    expect(sawDrive).toBe(true);
    expect(distance).toEqual({ distanceKm: 12.5, isEstimatedDistance: false });
  });

  it('prices S, M, and L from the estimated road distance', () => {
    const distance = estimateDrivingDistance(origin, destination);
    const rules = {
      ...businessRules,
      sizeSurchargeThb: { S: 0, M: 15, L: 40 },
    };
    const small = quoteOrder(800, distance.distanceKm, 'S', rules);
    const medium = quoteOrder(800, distance.distanceKm, 'M', rules);
    const large = quoteOrder(800, distance.distanceKm, 'L', rules);
    expect(medium.deliveryFee - small.deliveryFee).toBe(15);
    expect(large.deliveryFee - small.deliveryFee).toBe(40);
    expect(small.totalBuyerPay).toBe(small.itemPrice + small.deliveryFee);
    expect(large.sellerNet).toBe(large.itemPrice - large.commission);
    expect(JSON.stringify(small)).not.toContain('100.4747');
  });
});
