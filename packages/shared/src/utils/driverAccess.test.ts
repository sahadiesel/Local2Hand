import { describe, expect, it } from 'vitest';
import { nextActiveDriverIds, userStillNeedsDriver, type OpenDriverStop } from './driverAccess';

function stop(overrides: Partial<OpenDriverStop>): OpenDriverStop {
  return {
    tripId: 'trip-1',
    orderId: 'order-1',
    userId: 'seller-1',
    driverId: 'driver-1',
    tripStatus: 'IN_PROGRESS',
    stopStatus: 'PENDING',
    ...overrides,
  };
}

describe('activeDriverIds', () => {
  it('adds the assigned driver and removes that driver when the stop is closed', () => {
    expect(nextActiveDriverIds(['other'], 'driver-1', true)).toEqual(['other', 'driver-1']);
    expect(nextActiveDriverIds(['other', 'driver-1'], 'driver-1', true)).toEqual(['other', 'driver-1']);
    expect(nextActiveDriverIds(['other', 'driver-1'], 'driver-1', false)).toEqual(['other']);
  });

  it('keeps the driver while another open stop for the same person is still pending', () => {
    const stops = [
      stop({ orderId: 'order-1' }),
      stop({ orderId: 'order-2' }),
    ];
    expect(userStillNeedsDriver('seller-1', 'driver-1', stops, ['trip-1:order-1'])).toBe(true);
    expect(userStillNeedsDriver('seller-1', 'driver-1', stops, ['trip-1:order-1', 'trip-1:order-2'])).toBe(false);
  });

  it('drops the driver after delivery and ignores a finished trip', () => {
    const done = [stop({ stopStatus: 'DONE' })];
    expect(userStillNeedsDriver('seller-1', 'driver-1', done)).toBe(false);
    const finishedTrip = [stop({ tripStatus: 'COMPLETED', stopStatus: 'PENDING' })];
    expect(userStillNeedsDriver('seller-1', 'driver-1', finishedTrip)).toBe(false);
    const otherDriver = [stop({ driverId: 'driver-2' })];
    expect(userStillNeedsDriver('seller-1', 'driver-1', otherDriver)).toBe(false);
  });
});
