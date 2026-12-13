import { useEffect } from 'react';
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

export interface MapPoint {
  lat: number;
  lng: number;
  label: string;
  kind: 'PICKUP' | 'DROPOFF';
}

function Fit({ points }: { points: [number, number][] }) {
  const map = useMap();
  const key = points.map((point) => `${point[0]},${point[1]}`).join('|');
  useEffect(() => {
    const parsed = key.split('|').filter(Boolean).map((item) => {
      const [lat, lng] = item.split(',').map(Number);
      return [lat, lng] as [number, number];
    });
    if (parsed.length === 1) {
      const only = parsed[0];
      if (only) map.setView(only, 14);
      return;
    }
    if (parsed.length > 1) map.fitBounds(parsed, { padding: [24, 24] });
  }, [key, map]);
  return null;
}

export function StopsMap({ points }: { points: MapPoint[] }) {
  if (points.length === 0) {
    return <p className="text-sm text-stone-500">ยังไม่มีพิกัดของจุดแวะ</p>;
  }
  const center = points[0];
  if (!center) return null;
  const path = points.map((point) => [point.lat, point.lng] as [number, number]);
  return (
    <div className="h-80 overflow-hidden rounded-2xl border border-emerald-100">
      <MapContainer center={[center.lat, center.lng]} zoom={12} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fit points={path} />
        <Polyline positions={path} pathOptions={{ color: '#0E7A4B' }} />
        {points.map((point, index) => (
          <CircleMarker
            key={`${point.kind}-${point.lat}-${point.lng}-${index}`}
            center={[point.lat, point.lng]}
            radius={10}
            pathOptions={{
              color: point.kind === 'PICKUP' ? '#8A5A00' : '#0A5A38',
              fillColor: point.kind === 'PICKUP' ? '#F4C95D' : '#0E7A4B',
              fillOpacity: 1,
            }}
          >
            <Popup>{point.label}</Popup>
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
}
