import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

export type PinMapHandle = {
  moveTo: (latitude: number, longitude: number, placed?: boolean) => void;
};

type PinMapProps = {
  latitude: number;
  longitude: number;
  placed: boolean;
  onPlace: (latitude: number, longitude: number) => void;
};

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function mapDocument(latitude: number, longitude: number, placed: boolean): string {
  const lat = finite(latitude, 7.0084);
  const lng = finite(longitude, 100.4747);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { height: 100%; margin: 0; background: #e7e5e4; }
    #status { position: absolute; z-index: 500; left: 8px; right: 8px; top: 8px; color: #44403c; font: 14px sans-serif; }
  </style>
</head>
<body>
  <div id="status">กำลังเปิดแผนที่…</div>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    var marker = null;
    var map = null;
    function report(lat, lng) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ lat: lat, lng: lng }));
      }
    }
    function setPin(lat, lng, placed, pan) {
      if (!map) return;
      if (pan) map.setView([lat, lng], Math.max(map.getZoom(), 14));
      if (!placed) return;
      if (!marker) {
        marker = L.marker([lat, lng], { draggable: true }).addTo(map);
        marker.on('dragend', function () {
          var point = marker.getLatLng();
          report(point.lat, point.lng);
        });
      } else {
        marker.setLatLng([lat, lng]);
      }
    }
    window.setPin = setPin;
    if (!window.L) {
      document.getElementById('status').textContent = 'เปิดแผนที่ไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองใหม่';
    } else {
      document.getElementById('status').textContent = '';
      map = L.map('map', { zoomControl: true }).setView([${lat}, ${lng}], 14);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap'
      }).addTo(map);
      map.on('click', function (event) {
        setPin(event.latlng.lat, event.latlng.lng, true, false);
        report(event.latlng.lat, event.latlng.lng);
      });
      setPin(${lat}, ${lng}, ${placed ? 'true' : 'false'}, false);
    }
  </script>
</body>
</html>`;
}

export const PinMap = forwardRef<PinMapHandle, PinMapProps>(function PinMap(
  { latitude, longitude, placed, onPlace },
  ref,
) {
  const web = useRef<WebView<object>>(null);
  const fromMap = useRef(false);
  const html = useRef(mapDocument(latitude, longitude, placed));
  const latest = useRef({ latitude, longitude, placed });
  latest.current = { latitude, longitude, placed };

  function push(): void {
    const current = latest.current;
    const lat = finite(current.latitude, 7.0084);
    const lng = finite(current.longitude, 100.4747);
    web.current?.injectJavaScript(
      `window.setPin && window.setPin(${lat}, ${lng}, ${current.placed ? 'true' : 'false'}, true); true;`,
    );
  }

  useImperativeHandle(ref, () => ({
    moveTo(nextLat, nextLng, nextPlaced = true) {
      latest.current = { latitude: nextLat, longitude: nextLng, placed: nextPlaced };
      push();
    },
  }));

  useEffect(() => {
    if (fromMap.current) {
      fromMap.current = false;
      return;
    }
    push();
  }, [latitude, longitude, placed]);

  return (
    <View style={styles.frame}>
      <WebView<object>
        ref={web}
        originWhitelist={['*']}
        source={{ html: html.current, baseUrl: 'https://local2hand-131269.web.app' }}
        onLoadEnd={push}
        onMessage={(event) => {
          try {
            const data = JSON.parse(event.nativeEvent.data) as { lat?: number; lng?: number };
            if (typeof data.lat !== 'number' || typeof data.lng !== 'number') return;
            fromMap.current = true;
            onPlace(data.lat, data.lng);
          } catch {
            // Ignore a message that is not a pin.
          }
        }}
        javaScriptEnabled
        domStorageEnabled
        nestedScrollEnabled
        setSupportMultipleWindows={false}
        style={styles.web}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { borderRadius: 16, height: 220, overflow: 'hidden' },
  web: { backgroundColor: '#e7e5e4', flex: 1 },
});
