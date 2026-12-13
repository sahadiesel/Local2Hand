import { describe, expect, it } from 'vitest';
import { readTripPlan } from './tripPlan';

describe('trip plan', () => {
  it('requires one pickup and one drop-off for every order', () => {
    const ok = readTripPlan({
      tripDate: '2026-12-20',
      driverId: 'driver-1',
      vehiclePlate: 'กข 1234',
      stops: [
        { orderId: 'order-1', kind: 'PICKUP' },
        { orderId: 'order-2', kind: 'PICKUP' },
        { orderId: 'order-1', kind: 'DROPOFF' },
        { orderId: 'order-2', kind: 'DROPOFF' },
      ],
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.plan.orderIds).toEqual(['order-1', 'order-2']);

    const missingDrop = readTripPlan({
      tripDate: '2026-12-20',
      driverId: 'driver-1',
      vehiclePlate: 'กข 1234',
      stops: [
        { orderId: 'order-1', kind: 'PICKUP' },
        { orderId: 'order-1', kind: 'PICKUP' },
      ],
    });
    expect(missingDrop.ok).toBe(false);
  });
});
