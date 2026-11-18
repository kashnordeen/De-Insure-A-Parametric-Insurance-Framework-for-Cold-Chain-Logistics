import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { startPolling } from '../src/polling.js'

test('a slow request completes before the next poll is scheduled', async () => {
  let release
  let signal
  let calls = 0
  const scheduled = []
  const cancelled = []
  const stop = startPolling(async nextSignal => {
    calls++
    signal = nextSignal
    await new Promise(resolve => { release = resolve })
  }, 1000, (callback, delay) => { scheduled.push({ callback, delay }); return 123 }, id => cancelled.push(id))
  assert.equal(calls, 1)
  assert.equal(scheduled.length, 0)
  release()
  await setImmediate()
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].delay, 1000)
  stop()
  assert.equal(signal.aborted, true)
  assert.deepEqual(cancelled, [123])
})

test('cleanup aborts an in-flight request and prevents another poll', async () => {
  let release
  let signal
  const scheduled = []
  const stop = startPolling(async nextSignal => {
    signal = nextSignal
    await new Promise(resolve => { release = resolve })
  }, 1000, callback => scheduled.push(callback), () => {})
  stop()
  release()
  await setImmediate()
  assert.equal(signal.aborted, true)
  assert.equal(scheduled.length, 0)
})
