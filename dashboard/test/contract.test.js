import test from 'node:test'
import assert from 'node:assert/strict'
import { contractSnapshot, contractFlowSteps } from '../src/contract.js'

test('local policy uses actual API premium and oracle addresses', () => {
  const oracles = ['0x' + '1'.repeat(40), '0x' + '2'.repeat(40), '0x' + '3'.repeat(40)]
  const result = contractSnapshot({ connected: true, address: '0x' + '4'.repeat(40), state: 'Transit',
    coverage_eth: '0.1', premium_eth: '0.01', oracles })
  assert.equal(result.premiumEth, '0.01')
  assert.deepEqual(result.oracles, oracles)
})

test('disconnected or missing fields never imply configured oracles or premium', () => {
  const result = contractSnapshot({ connected: false, premium_eth: '0.01', oracles: ['stale'] })
  assert.equal(result.premiumEth, null)
  assert.deepEqual(result.oracles, [null, null, null])
  const incomplete = contractSnapshot({ connected: true, address: '0x' + '4'.repeat(40) })
  assert.equal(incomplete.premiumEth, null)
  assert.deepEqual(incomplete.oracles, [null, null, null])
})

test('safe completion and paid claims have distinct outcomes', () => {
  assert.deepEqual(contractFlowSteps('Completed').at(-1),
    { label: 'Completed safely', className: 'completed', icon: '✓' })
  assert.deepEqual(contractFlowSteps('Settled').at(-1),
    { label: 'Claim settled', className: 'danger', icon: '✓' })
  assert.deepEqual(contractFlowSteps('Transit').at(-1),
    { label: 'Journey outcome', className: '', icon: '' })
  assert.equal(contractFlowSteps('Unknown')[0].icon, '')
})
