const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Coarse cell used on public products. Precision 6 is about 1 km, not a door pin. */
export function encodeGeohash(lat: number, lng: number, precision = 6): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Coordinates must be finite numbers');
  if (precision < 1 || precision > 12) throw new Error('Geohash precision must be from 1 to 12');
  let hash = '';
  let bit = 0;
  let value = 0;
  let even = true;
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        value = value * 2 + 1;
        lngMin = mid;
      } else {
        value *= 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        value = value * 2 + 1;
        latMin = mid;
      } else {
        value *= 2;
        latMax = mid;
      }
    }
    even = !even;
    bit += 1;
    if (bit === 5) {
      hash += BASE32[value];
      bit = 0;
      value = 0;
    }
  }
  return hash;
}

/** Center of a geohash cell. Used only to estimate feed distance. */
export function decodeGeohash(hash: string): { lat: number; lng: number } {
  if (!/^[0123456789bcdefghjkmnpqrstuvwxyz]+$/.test(hash)) throw new Error('Invalid geohash');
  let even = true;
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  for (const char of hash) {
    const value = BASE32.indexOf(char);
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (even) {
        const mid = (lngMin + lngMax) / 2;
        if (value & mask) lngMin = mid;
        else lngMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (value & mask) latMin = mid;
        else latMax = mid;
      }
      even = !even;
    }
  }
  return { lat: (latMin + latMax) / 2, lng: (lngMin + lngMax) / 2 };
}
