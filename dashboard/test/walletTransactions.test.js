import test from 'node:test'
import assert from 'node:assert/strict'
import { policyActionGate, switchLocalChain } from '../src/walletTransactions.js'

const insurer = '0x0000000000000000000000000000000000000001'
const client = '0x0000000000000000000000000000000000000002'
const policy = { connected: true, deployment_verified: true, chain_id: 31337, state: 'Created', insurer, client, vote_count: 0 }

test('funding rejects mainnet, unknown deployments, wrong participants, and duplicate state', () => {
  assert.ok(policyActionGate('fundEscrow', policy, insurer, 1))
  assert.ok(policyActionGate('fundEscrow', { ...policy, deployment_verified: false }, insurer, 31337))
  assert.ok(policyActionGate('fundEscrow', policy, client, 31337))
  assert.ok(policyActionGate('fundEscrow', { ...policy, state: 'Funded' }, insurer, 31337))
  assert.equal(policyActionGate('fundEscrow', policy, insurer, 31337), null)
})
test('premium and completion require exact roles, active state, and no claim votes', () => {
  assert.equal(policyActionGate('payPremium', { ...policy, state: 'Funded' }, client, 31337), null)
  assert.ok(policyActionGate('payPremium', { ...policy, state: 'Funded' }, insurer, 31337))
  assert.equal(policyActionGate('completeJourneySafe', { ...policy, state: 'Transit' }, client, 31337), null)
  assert.ok(policyActionGate('completeJourneySafe', { ...policy, state: 'Transit', vote_count: 1 }, insurer, 31337))
  assert.ok(policyActionGate('unknown', policy, insurer, 31337))
})
test('adding a network never assumes the wallet actually switched', async () => {
  const calls = []
  const ethereum = { async request({ method }) {
    calls.push(method)
    if (method === 'wallet_switchEthereumChain' && calls.length === 1) throw { code: 4902 }
    if (method === 'eth_chainId') return '0x1'
  } }
  await assert.rejects(switchLocalChain(ethereum), /did not switch/)
  assert.deepEqual(calls, ['wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_switchEthereumChain', 'eth_chainId'])
})
