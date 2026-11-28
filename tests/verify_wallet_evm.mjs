// Runs only under verify_local_evm.py --wallet, against its owned test node.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { sendPolicyTransaction } from '../dashboard/src/walletTransactions.js'
const require = createRequire(new URL('../dashboard/package.json', import.meta.url))
const { JsonRpcProvider, Contract, formatEther, keccak256 } = require('ethers')
const manifest = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
assert.equal(manifest.network, 'localhost')
assert.equal(manifest.chainId, 31337)
const provider = new JsonRpcProvider('http://127.0.0.1:8545')
const contract = new Contract(manifest.address, manifest.abi, provider)
let activeAccount = manifest.insurer
let mockChain = null
let calls = 0
let replacementMode = null
const ethereum = { async request({ method, params = [] }) {
  if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [activeAccount]
  if (method === 'eth_chainId' && mockChain) return mockChain
  if (method === 'eth_sendTransaction') {
    calls++
    assert.equal(params[0].to.toLowerCase(), manifest.address.toLowerCase())
    assert.equal(params[0].from.toLowerCase(), activeAccount.toLowerCase())
    if (replacementMode) {
      const hash = await provider.send(method, params)
      const original = await provider.getTransaction(hash)
      await provider.send('eth_sendTransaction', [{ ...params[0],
        to: replacementMode === 'cancel' ? activeAccount : params[0].to,
        value: replacementMode === 'cancel' ? '0x0' : params[0].value,
        data: replacementMode === 'cancel' ? '0x' : params[0].data,
        gasPrice: '0x' + (original.gasPrice * 3n).toString(16),
      }])
      await provider.send('evm_mine', [])
      await provider.send('evm_setAutomine', [true])
      return hash
    }
  }
  return provider.send(method, params)
} }
async function snapshot() {
  const state = Number(await contract.currentState())
  return { connected: true, deployment_verified: true, chain_id: 31337,
    state: ['Created', 'Funded', 'Transit', 'Settled', 'Completed'][state],
    address: manifest.address, deployment_tx: manifest.transactionHash,
    deployment_block_hash: manifest.blockHash, code_hash: keccak256(await provider.getCode(manifest.address)),
    insurer: await contract.insurer(), client: await contract.client(),
    coverage_wei: (await contract.coverageAmount()).toString(), premium_wei: (await contract.premium()).toString(),
    vote_count: Number(await contract.voteCount(1)),
  }
}
async function act(action, policy = null) {
  return sendPolicyTransaction({ ethereum, policy: policy || await snapshot(), account: activeAccount, action })
}
try {
  const initial = await snapshot()
  activeAccount = manifest.client
  await assert.rejects(act('fundEscrow', initial), /Only the configured insurer/)
  activeAccount = manifest.insurer
  mockChain = '0x1'
  await assert.rejects(act('fundEscrow', initial), /Switch your wallet/)
  mockChain = null
  await assert.rejects(act('fundEscrow', { ...initial, deployment_block_hash: '0x' + '11'.repeat(32) }), /same deployment/)
  await assert.rejects(act('fundEscrow', { ...initial, coverage_wei: '1' }), /payment amounts changed/)
  assert.equal(calls, 0, 'Blocked actions must not request any transaction')
  await provider.send('evm_setAutomine', [false])
  replacementMode = 'cancel'
  await assert.rejects(act('fundEscrow'), /different transaction/)
  assert.equal(Number(await contract.currentState()), 0, 'Cancellation cannot be shown as funding')
  await provider.send('evm_setAutomine', [false])
  replacementMode = 'same'
  const funded = await act('fundEscrow')
  replacementMode = null
  assert.equal(funded.status, 'confirmed')
  assert.notEqual(funded.hash, funded.original_hash, 'A repriced transaction must follow its replacement receipt')
  assert.equal(await provider.getBalance(manifest.address, 'latest'), BigInt(manifest.coverage))
  await assert.rejects(act('fundEscrow'), /only be funded once/)
  const insurerBeforePremium = await provider.getBalance(manifest.insurer, 'latest')
  activeAccount = manifest.client
  await act('payPremium')
  assert.equal(Number(await contract.currentState()), 2)
  const insurerAfterPremium = BigInt(await provider.send('eth_getBalance', [manifest.insurer, 'latest']))
  assert.equal(insurerAfterPremium - insurerBeforePremium, BigInt(manifest.premium))
  await act('completeJourneySafe')
  assert.equal(Number(await contract.currentState()), 4)
  assert.equal(BigInt(await provider.send('eth_getBalance', [manifest.address, 'latest'])), 0n)
  assert.equal(BigInt(await provider.send('eth_getBalance', [manifest.insurer, 'latest'])) - insurerAfterPremium, BigInt(manifest.coverage))
  assert.equal(calls, 4)
  console.log(JSON.stringify({ result: 'PASS', source: 'real_local_evm_with_EIP1193_adapter',
    funding: 'confirmed', exact_premium: 'confirmed', safe_completion: 'confirmed', transaction_count: calls,
    cancellation_detected: true, same_intent_replacement_confirmed: true,
    wrong_role_blocked: true, wrong_chain_blocked: true, stale_deployment_blocked: true, changed_amount_blocked: true,
    coverage_eth: formatEther(manifest.coverage), browser_extension_approval: 'separate manual rehearsal required' }, null, 2))
} finally { provider.destroy() }
