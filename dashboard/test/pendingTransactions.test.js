import test from 'node:test'
import assert from 'node:assert/strict'
import { loadUnresolved, saveUnresolved, clearUnresolved } from '../src/pendingTransactions.js'
const store = () => { const map = new Map(); return { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) } }
const id = 'ab'.repeat(32), other = 'cd'.repeat(32)
const record = { hash: null, from: '0x' + '11'.repeat(20), to: '0x' + '22'.repeat(20),
  deployment_tx: '0x' + '33'.repeat(32), deployment_block_hash: '0x' + '44'.repeat(32), nonce: 3, start_block: 4, data: '0xabcd', value: '1000' }
test('unresolved intent survives remount and is scoped to its deployment', () => {
  const storage = store()
  assert.equal(saveUnresolved(id, record, storage), true)
  assert.equal(loadUnresolved(id, storage).nonce, 3)
  assert.equal(loadUnresolved(other, storage), null)
  clearUnresolved(other, storage)
  assert.ok(loadUnresolved(id, storage))
  clearUnresolved(id, storage)
  assert.equal(loadUnresolved(id, storage), null)
})
test('corrupt transaction records and storage failures do not crash the UI', () => {
  const storage = store()
  saveUnresolved(id, { ...record, nonce: -1 }, storage)
  assert.equal(loadUnresolved(id, storage), null)
  assert.equal(loadUnresolved('invalid', storage), null)
  assert.equal(saveUnresolved(id, record, { setItem() { throw Error('quota') } }), false)
})
