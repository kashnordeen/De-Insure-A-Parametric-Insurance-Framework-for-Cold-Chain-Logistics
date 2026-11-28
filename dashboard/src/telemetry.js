// Telemetry parsing and bounded history shared by the live polling view.
export function normalizeTelemetry(data, now = Date.now() / 1000) {
  const number = (value, min = -Infinity, max = Infinity) => (
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null
  )
  const updated = number(data?.updated, 1)
  const online = data?.online === true && updated !== null && now - updated < 120 && updated <= now + 60
  const lat = online ? number(data.lat, -90, 90) : null
  const lng = online ? number(data.lng, -180, 180) : null
  return {
    online, updated,
    device_id: typeof data?.device_id === 'string' ? data.device_id.slice(0, 128) : null,
    seq: Number.isSafeInteger(data?.seq) ? data.seq : null,
    source: ['serial', 'aws_iot'].includes(data?.source) ? data.source : null,
    packetKey: online ? `${data.device_id}:${data.seq}:${data.nonce}:${updated}` : null,
    temp: online ? number(data.temp, -50, 80) : null,
    hum: online ? number(data.hum, 0, 100) : null,
    battery: online ? number(data.battery, 0, 100) : null,
    sig: online && typeof data.sig === 'string' ? data.sig : '0x',
    lat: lat !== null && lng !== null ? lat : null,
    lng: lat !== null && lng !== null ? lng : null,
  }
}

export function telemetrySourceLabel(source) {
  return source === 'serial' ? 'USB telemetry' : source === 'aws_iot' ? 'AWS IoT telemetry' : 'Telemetry'
}

export const emptyTelemetryHistory = () => ({
  packetKey: null, temperatures: [], humidities: [], batteries: [], route: [], logs: [],
})

export function ingestTelemetry(history, data, now) {
  const reading = normalizeTelemetry(data, now)
  if (!reading.online || reading.packetKey === history.packetKey) return { ...history, reading, newPacket: false }
  const append = (values, value) => value === null ? values : [...values.slice(-15), value]
  const date = new Date(reading.updated * 1000)
  const last = history.route.at(-1)
  const moved = reading.lat !== null && reading.lng !== null && (!last || last[0] !== reading.lat || last[1] !== reading.lng)
  const status = reading.temp === null ? 'Sensor unavailable' : reading.temp > 15 ? 'Thermal Spike'
    : reading.temp >= 2 && reading.temp <= 8 ? 'Optimal' : 'Outside target'
  return {
    packetKey: reading.packetKey, reading, newPacket: true,
    temperatures: append(history.temperatures, reading.temp),
    humidities: append(history.humidities, reading.hum),
    batteries: append(history.batteries, reading.battery),
    route: moved ? [...history.route.slice(-199), [reading.lat, reading.lng]] : history.route,
    logs: [{ ...reading, id: reading.packetKey, time: date.toLocaleTimeString(),
      date: date.toLocaleDateString(), status }, ...history.logs].slice(0, 100),
  }
}

export function telemetryCsv(logs) {
  const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`
  const header = ['Timestamp', 'Date', 'Temperature (°C)', 'Humidity (%)', 'Battery (%)', 'Latitude', 'Longitude', 'ECDSA Signature', 'Status']
  const rows = logs.map(log => [log.time, log.date, log.temp, log.hum, log.battery, log.lat, log.lng, log.sig, log.status])
  return [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n')
}

export function downloadCsv(logs, document = globalThis.document, urlApi = URL, schedule = setTimeout) {
  const url = urlApi.createObjectURL(new Blob([telemetryCsv(logs)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `DeInsure_Telemetry_Log_${Date.now()}.csv`
  try {
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    schedule(() => urlApi.revokeObjectURL(url), 0)
  }
}
