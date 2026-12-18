import * as Location from 'expo-location';

export async function describeArea(lat: number, lng: number): Promise<string> {
  try {
    const places = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    const place = places[0];
    const text = [place?.district, place?.subregion, place?.city].filter(Boolean).join(' ');
    return text || 'ในพื้นที่ให้บริการ';
  } catch {
    return 'ในพื้นที่ให้บริการ';
  }
}
