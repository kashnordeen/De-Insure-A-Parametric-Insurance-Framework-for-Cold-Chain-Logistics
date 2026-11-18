import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTelemetry, emptyTelemetryHistory, ingestTelemetry, telemetryCsv, downloadCsv, telemetrySourceLabel } from '../src/telemetry.js'

const now = 1_800_000_000
const packet = changes => ({ online: true, updated: now, device_id: 'device', seq: 1, nonce: 1,
  temp: 5, hum: 65, battery: 80, lat: 0, lng: 23, ...changes })

test('transport labels reflect backend source even while the device is offline', () => {
  const reading = normalizeTelemetry(packet({ source: 'serial', online: false }), now)
  assert.equal(telemetrySourceLabel(reading.source), 'USB telemetry')
  assert.equal(telemetrySourceLabel(normalizeTelemetry(packet({ source: 'aws_iot' }), now).source), 'AWS IoT telemetry')
  assert.equal(telemetrySourceLabel(normalizeTelemetry(packet({ source: 'unknown' }), now).source), 'Telemetry')
})

test('explicit offline response clears readings despite a recent timestamp', () => {
  const reading = normalizeTelemetry(packet({ online: false }), now)
  assert.equal(reading.online, false)
  assert.equal(reading.temp, null)
})

test('zero latitude or longitude remains a valid GPS fix', () => {
  assert.equal(normalizeTelemetry(packet(), now).lat, 0)
  assert.equal(normalizeTelemetry(packet({ lat: 23, lng: 0 }), now).lng, 0)
})

test('repeated polls of the same packet add one chart sample and log record', () => {
  const first = ingestTelemetry(emptyTelemetryHistory(), packet(), now)
  const repeated = ingestTelemetry(first, packet(), now)
  assert.equal(repeated.newPacket, false)
  assert.deepEqual(repeated.temperatures, [5])
  assert.equal(repeated.logs.length, 1)
})

test('malformed and stale readings are never displayed as live', () => {
  assert.equal(normalizeTelemetry(packet({ updated: now - 121 }), now).online, false)
  assert.equal(normalizeTelemetry(packet({ temp: '5' }), now).temp, null)
  assert.equal(normalizeTelemetry(packet({ hum: Infinity }), now).hum, null)
})

test('a sensor failure is labelled unavailable rather than optimal', () => {
  const next = ingestTelemetry(emptyTelemetryHistory(), packet({ temp: null }), now)
  assert.equal(next.logs[0].status, 'Sensor unavailable')
})

test('route history is bounded and does not repeat stationary coordinates', () => {
  let state = emptyTelemetryHistory()
  for (let i = 1; i <= 250; i++) {
    state = ingestTelemetry(state, packet({ seq: i, nonce: i, updated: now + i, lat: i / 1000 }), now + i)
  }
  assert.equal(state.route.length, 200)
  assert.equal(state.logs.length, 100)
  assert.equal(state.temperatures.length, 16)
  const still = ingestTelemetry(state, packet({ seq: 251, nonce: 251, updated: now + 251, lat: .25 }), now + 251)
  assert.equal(still.route.length, 200)
  assert.deepEqual(still.route.at(-1), [.25, 23])
})

test('CSV escapes quotes and leaves unavailable readings empty', () => {
  const csv = telemetryCsv([{ time: '12:00', date: 'today', temp: null, hum: 60, status: 'Sensor "unavailable"' }])
  assert.match(csv, /"12:00","today","","60"/)
  assert.match(csv, /"Sensor ""unavailable"""/)
})

test('CSV download releases its blob URL and temporary link', () => {
  let clicked = false
  let removed = false
  let appended = false
  const callbacks = []
  const revoked = []
  const link = { click() { clicked = true }, remove() { removed = true } }
  downloadCsv([], { createElement: () => link, body: { append() { appended = true } } },
    { createObjectURL: () => 'blob:csv', revokeObjectURL: url => revoked.push(url) }, callback => callbacks.push(callback))
  assert.equal(appended && clicked && removed, true)
  assert.equal(link.href, 'blob:csv')
  callbacks.forEach(callback => callback())
  assert.deepEqual(revoked, ['blob:csv'])
})
