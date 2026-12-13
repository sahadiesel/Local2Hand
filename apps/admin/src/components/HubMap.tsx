import { useEffect } from 'react';
import { Circle, CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

function Recenter({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], map.getZoom());
  }, [lat, lng, map]);
  return null;
}

function ClickCatcher({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
}

export function HubMap({
  lat,
  lng,
  radiusKm,
  onPick,
}: {
  lat: number;
  lng: number;
  radiusKm: number;
  onPick: (lat: number, lng: number) => void;
}) {
  return (
    <div className="h-80 overflow-hidden rounded-2xl border border-emerald-100">
      <MapContainer center={[lat, lng]} zoom={11} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Recenter lat={lat} lng={lng} />
        <ClickCatcher onPick={onPick} />
        <Circle
          center={[lat, lng]}
          radius={Math.max(0, radiusKm) * 1000}
          pathOptions={{ color: '#0E7A4B', fillColor: '#0E7A4B', fillOpacity: 0.15 }}
        />
        <CircleMarker center={[lat, lng]} radius={8} pathOptions={{ color: '#0A5A38', fillColor: '#0E7A4B', fillOpacity: 1 }} />
      </MapContainer>
    </div>
  );
}
