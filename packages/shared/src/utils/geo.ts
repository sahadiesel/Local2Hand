import { businessRules, type BusinessRules } from '../config/businessRules';
import type { GeoPoint } from '../types/schema';

const EARTH_RADIUS_KM = 6371;

function assertFinitePoint(point: GeoPoint, label: string): void {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) {
    throw new Error(`${label} coordinates must be finite numbers`);
  }
}

/** Great-circle distance in kilometres. */
export function haversineKm(from: GeoPoint, to: GeoPoint): number {
  assertFinitePoint(from, 'Origin');
  assertFinitePoint(to, 'Destination');
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Accepts `lat, lng`, a Google Maps `@lat,lng` pin, or a `!3dlat!4dlng` link. */
export function parseLatLng(input: string): GeoPoint | null {
  const embedded = input.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  const atPin = input.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  const pair = input.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
  const match = embedded ?? atPin ?? pair;
  if (!match?.[1] || !match[2]) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/** True when the point is within the hub service radius (default 30 km around Hat Yai). */
export function isWithinServiceRadius(
  lat: number,
  lng: number,
  rules: BusinessRules = businessRules,
): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  const distance = haversineKm({ lat, lng }, { lat: rules.hub.lat, lng: rules.hub.lng });
  return distance <= rules.serviceRadiusKm;
}
