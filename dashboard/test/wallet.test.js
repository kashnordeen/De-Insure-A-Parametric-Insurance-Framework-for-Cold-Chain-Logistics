import test from 'node:test'
import assert from 'node:assert/strict'
import { readWallet, walletNetworkLabel } from '../src/wallet.js'

test('wallet network names identify mainnet and unknown chains honestly', () => {
  assert.equal(walletNetworkLabel(1n), 'Ethereum Mainnet')
  assert.equal(walletNetworkLabel(31337n), 'Hardhat Localhost')
  assert.equal(walletNetworkLabel(137n), 'Chain 137')
})

test('a disconnected wallet returns no stale address or balance', async () => {
  assert.equal(await readWallet({ request: async () => [] }), null)
})

test('wallet snapshot reads the active account balance and network', async () => {
  const address = '0x0000000000000000000000000000000000000001'
  const requested = []
  const ethereum = { async request({ method }) {
    requested.push(method)
    if (method === 'eth_requestAccounts') return [address]
    if (method === 'eth_chainId') return '0x7a69'
    if (method === 'eth_getBalance') return '0xde0b6b3a7640000'
    throw new Error(`Unexpected wallet call: ${method}`)
  } }
  assert.deepEqual(await readWallet(ethereum, true), { address, balance: '1.000', network: 'Hardhat Localhost' })
  assert.equal(requested.includes('eth_requestAccounts'), true)
})
