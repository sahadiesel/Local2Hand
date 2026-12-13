import { haversineKm, type GeoPoint } from '@local2hand/shared';

/** Road distance stand-in when Routes API is mocked or the server key is absent. */
export const ESTIMATED_ROAD_FACTOR = 1.25;
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

export interface DrivingDistance {
  distanceKm: number;
  isEstimatedDistance: boolean;
}

export class RoutesRequestError extends Error {
  constructor() {
    super('ROUTES_FAILED');
    this.name = 'RoutesRequestError';
  }
}

function roundKm(km: number): number {
  return Math.round(km * 1000) / 1000;
}

export function estimateDrivingDistance(origin: GeoPoint, destination: GeoPoint): DrivingDistance {
  return {
    distanceKm: roundKm(haversineKm(origin, destination) * ESTIMATED_ROAD_FACTOR),
    isEstimatedDistance: true,
  };
}

/** Live only when a key is present and ROUTES_API_MODE is not MOCK. */
export function routesMode(env: NodeJS.ProcessEnv): 'live' | 'estimate' {
  const mode = (env.ROUTES_API_MODE ?? '').trim().toUpperCase();
  const key = (env.GOOGLE_MAPS_SERVER_KEY ?? '').trim();
  if (mode === 'MOCK' || !key) return 'estimate';
  return 'live';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * Driving distance from the seller pin to the buyer pin.
 * The return value is kilometres and an estimate flag. Coordinates are not copied out.
 */
export async function computeDrivingDistanceKm(
  origin: GeoPoint,
  destination: GeoPoint,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<DrivingDistance> {
  if (routesMode(env) === 'estimate') return estimateDrivingDistance(origin, destination);
  const key = (env.GOOGLE_MAPS_SERVER_KEY ?? '').trim();
  let response: Response;
  try {
    response = await fetchImpl(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.distanceMeters',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        travelMode: 'DRIVE',
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RoutesRequestError();
  }
  if (!response.ok) {
    console.error('Routes API failed', { status: response.status });
    throw new RoutesRequestError();
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new RoutesRequestError();
  }
  const root = asRecord(body);
  const routes = root && Array.isArray(root.routes) ? root.routes : [];
  const first = asRecord(routes[0]);
  const meters = first?.distanceMeters;
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) throw new RoutesRequestError();
  return { distanceKm: roundKm(meters / 1000), isEstimatedDistance: false };
}
