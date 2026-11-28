import test from 'node:test'
import assert from 'node:assert/strict'
import { cargoLocation, cargoAlerts } from '../src/cargo.js'

test('cargo map preserves valid zero coordinates and distinguishes stale location', () => {
  const records = [{ lat: 0, lng: 0, timestamp: 30 }, { lat: 200, lng: 30, timestamp: 40 }, { lat: 20, lng: 80, timestamp: 20 }]
  const stale = cargoLocation(records, { online: false, lat: null, lng: null })
  assert.deepEqual(stale.position, [0, 0])
  assert.equal(stale.label, 'Last known location')
  assert.deepEqual(stale.route, [[20, 80], [0, 0]])
  const live = cargoLocation(records, { online: true, lat: 0, lng: 70, updated: 50 })
  assert.deepEqual(live.position, [0, 70])
  assert.equal(live.current, true)
  assert.equal(cargoLocation([], { online: false }).position, null)
})

test('alerts use actual missing and thermal states without treating zero as unavailable', () => {
  const reading = { online: true, temp: 0, hum: 0, battery: 0, lat: 0, lng: 0 }
  const alerts = cargoAlerts({ reading, apiOnline: true, health: { telemetry_source: 'serial' } })
  assert.deepEqual(alerts.map(alert => alert.id), ['temp'])
  assert.equal(alerts[0].level, 'warning')
  assert.equal(cargoAlerts({ reading: { ...reading, temp: 16 }, apiOnline: true, health: {} })[0].level, 'critical')
})
