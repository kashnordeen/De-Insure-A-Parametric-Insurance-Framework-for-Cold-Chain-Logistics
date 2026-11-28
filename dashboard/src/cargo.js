export const validFix = row => typeof row?.lat === 'number' && Number.isFinite(row.lat) && Math.abs(row.lat) <= 90
  && typeof row?.lng === 'number' && Number.isFinite(row.lng) && Math.abs(row.lng) <= 180

export function cargoLocation(records, reading) {
  const route = records.filter(row => validFix(row) && Number.isFinite(row.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp).slice(-180)
  const last = route.at(-1)
  const current = reading.online && validFix(reading)
  const positions = route.map(row => [row.lat, row.lng])
  if (current && (!last || last.lat !== reading.lat || last.lng !== reading.lng)) positions.push([reading.lat, reading.lng])
  return { current, position: current ? [reading.lat, reading.lng] : last ? [last.lat, last.lng] : null,
    timestamp: current ? reading.updated : last?.timestamp,
    route: positions, label: current ? 'Live GPS fix' : last ? 'Last known location' : 'Awaiting GPS fix' }
}

export function cargoAlerts({ reading, apiOnline, health }) {
  const alerts = []
  if (apiOnline === false) alerts.push({ id: 'api', level: 'critical', title: 'Telemetry service unavailable', detail: 'Start the local service to resume monitoring.', action: 'system' })
  else if (!reading.online) alerts.push({ id: 'device', level: 'warning', title: 'Waiting for the cargo device', detail: 'No fresh, verified packet has arrived from the ESP32.', action: 'system' })
  if (reading.temp !== null && (reading.temp < 2 || reading.temp > 8)) alerts.push({ id: 'temp', level: reading.temp > 15 ? 'critical' : 'warning', title: reading.temp > 15 ? 'Thermal threshold exceeded' : 'Temperature outside target', detail: `${reading.temp.toFixed(1)}°C recorded. Cargo target is 2–8°C; the thermal claim rule is above 15°C.`, action: 'telemetry' })
  if (!validFix(reading)) alerts.push({ id: 'gps', level: 'info', title: 'GPS is acquiring a location', detail: 'Give the receiver a clear view of the sky. The truck appears after a verified fix.', action: 'tracking' })
  if (reading.battery === null) alerts.push({ id: 'battery', level: 'info', title: 'Battery measurement unavailable', detail: 'The battery circuit and calibration still need a physical check.', action: 'system' })
  if (health.telemetry_source === 'aws_iot' && health.transport_status !== 'CONNECTED') alerts.push({ id: 'cloud', level: 'warning', title: 'Cloud transport is not connected', detail: 'Complete the replacement AWS certificate setup or use signed USB telemetry.', action: 'system' })
  return alerts
}
