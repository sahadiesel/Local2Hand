import { describe, expect, it } from 'vitest';
import { bannerPlacement, LOGIN_BANNER_STORAGE_PATH } from './bannerFrame';

describe('bannerPlacement', () => {
  it('uses the whole image when it already matches the frame', () => {
    const placed = bannerPlacement(1600, 500, 640, 200, 1, 0, 0);
    expect(placed?.width).toBeCloseTo(640);
    expect(placed?.height).toBeCloseTo(200);
    expect(placed?.source.x).toBeCloseTo(0);
    expect(placed?.source.y).toBeCloseTo(0);
    expect(placed?.source.width).toBeCloseTo(1600);
    expect(placed?.source.height).toBeCloseTo(500);
  });

  it('crops the vertical center and keeps the frame covered', () => {
    const placed = bannerPlacement(1600, 1000, 640, 200, 1, 0, 0);
    expect(placed?.source.x).toBeCloseTo(0);
    expect(placed?.source.width).toBeCloseTo(1600);
    expect(placed?.source.y).toBeCloseTo(250);
    expect(placed?.source.height).toBeCloseTo(500);
  });

  it('pans sideways after zoom and ignores a pan past the edge', () => {
    const placed = bannerPlacement(1600, 500, 640, 200, 2, 10_000, 0);
    expect(placed?.source.x).toBeCloseTo(0);
    expect(placed?.source.width).toBeCloseTo(800);
    expect(placed?.left).toBeGreaterThanOrEqual(-0.01);
    const other = bannerPlacement(1600, 500, 640, 200, 2, -10_000, 0);
    expect(other?.source.x).toBeCloseTo(800);
    expect((other?.source.x ?? 0) + (other?.source.width ?? 0)).toBeCloseTo(1600);
  });

  it('rejects a frame that has no size', () => {
    expect(bannerPlacement(0, 500, 640, 200, 1, 0, 0)).toBeNull();
  });

  it('stores the banner at one object path', () => {
    expect(LOGIN_BANNER_STORAGE_PATH).toBe('login_banner/current.jpg');
  });
});
