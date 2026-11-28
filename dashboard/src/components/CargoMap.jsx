import { useEffect, useMemo, useState } from 'react';
import { MapContainer, GeoJSON, Marker, Popup, Polyline, TileLayer, useMap } from 'react-leaflet';
import { divIcon } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { cargoLocation } from '../cargo.js';
import Icon from './Icon.jsx';
const truckIcon = divIcon({
  className: 'cargo-truck-marker',
  iconSize: [48, 48],
  iconAnchor: [24, 24],
  html: '<span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M2 5h12v12H2z M14 9h4l4 4v4h-8"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg></span>'
});
const worldStyle = { color: '#b7c9d1', weight: 1, fillColor: '#edf3e9', fillOpacity: 1 };
function MapControls({
  location,
  recenter
}) {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({
      animate: false
    }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  useEffect(() => {
    map.setView(location.position || [22.7, 79], location.position ? 12 : 4, {
      animate: false
    });
    // Center on a first fix or an explicit recenter; do not fight the user's pan.
  }, [map, !!location.position, recenter]);
  return null;
}
export default function CargoMap({
  records,
  reading,
  expanded = false
}) {
  const location = useMemo(() => cargoLocation(records, reading), [records, reading.online, reading.lat, reading.lng, reading.updated]);
  const [geography, setGeography] = useState(null);
  const [mapError, setMapError] = useState('');
  const [streets, setStreets] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recenter, setRecenter] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/maps/world.json', {
      signal: controller.signal
    }).then(response => {
      if (!response.ok) throw new Error('Map unavailable');
      return response.json();
    }).then(setGeography).catch(error => {
      if (error.name !== 'AbortError') setMapError('The local basemap could not load. GPS coordinates remain available below.');
    });
    return () => controller.abort();
  }, []);
  return <section className={`panel cargo-map-panel ${expanded ? 'map-expanded' : ''}`} aria-label="Cargo location map">
    <div className="panel-heading"><div><span className="eyebrow">LIVE TRACKING</span><h2>Cargo location</h2></div><span className={`status ${location.current ? 'positive' : 'neutral'}`}><Icon name="pin" size={14} />{location.label}</span></div>
    <div className="cargo-map-surface">
      <MapContainer center={location.position || [22.7, 79]} zoom={location.position ? 12 : 4} minZoom={2} maxZoom={18} scrollWheelZoom={false} className="cargo-map" attributionControl={true}>
        {geography && !streets && <GeoJSON data={geography} style={worldStyle} attribution="Made with Natural Earth" />}
        {streets && <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" referrerPolicy="strict-origin-when-cross-origin" attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors' eventHandlers={{
          tileerror: () => setMapError('Street tiles are unavailable. Switch to the local map or check your connection.')
        }} />}
        {location.route.length > 1 && <Polyline positions={location.route} pathOptions={{
          color: '#2463eb',
          weight: 4,
          opacity: .85
        }} />}
        {location.position && <Marker position={location.position} icon={truckIcon} title="ESP32 cargo truck"><Popup><strong>ESP32 cargo truck</strong><br />{reading.device_id || 'Provisioned cargo device'}<br />{location.label}<br />{new Date(location.timestamp * 1000).toLocaleString()}</Popup></Marker>}
        <MapControls location={location} recenter={recenter} />
      </MapContainer>
      <div className="map-toolbar"><button className="map-control" onClick={() => streets ? (setStreets(false), setMapError('')) : setConsent(!consent)}>{streets ? 'Local map' : 'Street map'}</button><button className="map-control icon-button" title="Center on cargo" aria-label="Center on cargo" disabled={!location.position} onClick={() => setRecenter(value => value + 1)}><Icon name="target" size={18} /></button></div>
      {!location.position && <div className="map-empty-state"><span className="truck-illustration"><Icon name="truck" size={30} /></span><div><strong>Your cargo belongs here.</strong><p>The truck will appear when the ESP32 reports a GPS fix.</p></div><span className="status neutral">No location yet</span></div>}
      {consent && <div className="map-consent" role="region" aria-label="Street map privacy"><strong>Load street detail?</strong><p>OpenStreetMap receives the map area you view, which can reveal cargo location. The local map stays on this computer.</p><div className="inline-controls"><button className="button compact" onClick={() => {
            setStreets(true);
            setConsent(false);
            setMapError('');
          }}>Load OpenStreetMap</button><button className="button secondary compact" onClick={() => setConsent(false)}>Keep local map</button></div></div>}
    </div>
    {mapError && <p className="map-error" role="status">{mapError}</p>}
    <div className="panel-foot"><span><i className={`legend-dot ${location.current ? 'green' : ''}`} />{location.current ? 'Live cargo position' : location.position ? 'Historical GPS; device position is not live' : 'Overview map · no assumed cargo position'}</span><span className="mono">{location.position ? location.position.map(number => number.toFixed(5)).join(', ') : 'GPS —'}</span></div>
  </section>;
}
