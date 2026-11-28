// The browser wallet owns all signing keys. Only the verified local demo chain is writable.
export const LOCAL_CHAIN_ID = 31337
export const POLICY_ABI = [
  'function currentState() view returns (uint8)', 'function insurer() view returns (address)',
  'function client() view returns (address)', 'function premium() view returns (uint256)',
  'function coverageAmount() view returns (uint256)', 'function currentJourneyId() view returns (uint256)',
  'function voteCount(uint256) view returns (uint8)', 'function fundEscrow() payable',
  'function payPremium() payable', 'function completeJourneySafe()',
]
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

export function policyActionGate(action, policy, account, chainId) {
  if (policy?.loading) return 'Loading the current policy. Please wait.'
  if (!policy?.connected || !policy.deployment_verified) return 'Deploy and verify the policy on the current local chain first.'
  if (!account) return 'Connect your browser wallet to sign.'
  if (Number(chainId) !== LOCAL_CHAIN_ID || Number(policy.chain_id) !== LOCAL_CHAIN_ID) return 'Switch your wallet to Hardhat Localhost (31337).'
  if (action === 'fundEscrow') {
    if (!same(account, policy.insurer)) return 'Only the configured insurer can fund coverage.'
    if (policy.state !== 'Created') return 'Coverage can only be funded once, from Created.'
  } else if (action === 'payPremium') {
    if (!same(account, policy.client)) return 'Switch to the configured client account to pay the premium.'
    if (policy.state !== 'Funded') return 'The insurer must fund coverage before the premium is paid.'
  } else if (action === 'completeJourneySafe') {
    if (!same(account, policy.client) && !same(account, policy.insurer)) return 'Only the insurer or client can complete transit.'
    if (policy.state !== 'Transit') return 'Safe completion requires active transit.'
    if (policy.vote_count !== 0 || policy.claim_pending) return 'Claim attestation is pending; escrow cannot be withdrawn.'
  } else return 'Unknown policy action.'
  return null
}

export function walletError(error) {
  if (error?.code === 4001 || error?.code === 'ACTION_REJECTED') return 'You cancelled the wallet request. No confirmed transaction was recorded.'
  if (error?.code === 'INSUFFICIENT_FUNDS') return 'This local test account needs enough test ETH for the payment and gas.'
  if (error?.code === 'TIMEOUT') return 'Confirmation is taking longer than expected. Check the submitted hash before retrying.'
  if (error?.code === 'CALL_EXCEPTION') return 'The contract rejected this action. Refresh the policy and check its state and signer.'
  return error?.safeMessage || 'The wallet action could not finish. Check the account, network, and current policy before retrying.'
}

function refuse(message) {
  throw Object.assign(new Error(message), { safeMessage: message })
}

export async function switchLocalChain(ethereum) {
  try {
    await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x7a69' }] })
  } catch (error) {
    if (Number(error.code) !== 4902) throw error
    await ethereum.request({ method: 'wallet_addEthereumChain', params: [{
      chainId: '0x7a69', chainName: 'De-Insure Local Test Chain',
      rpcUrls: ['http://127.0.0.1:8545'], nativeCurrency: { name: 'Test Ether', symbol: 'ETH', decimals: 18 },
    }] })
    await ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x7a69' }] })
  }
  if (Number(await ethereum.request({ method: 'eth_chainId' })) !== LOCAL_CHAIN_ID) refuse('Your wallet did not switch to the local chain.')
}

export async function reconcileLocalTransaction(record, wait = false) {
  const { JsonRpcProvider, FetchRequest } = await import('ethers')
  const request = new FetchRequest('http://127.0.0.1:8545')
  request.timeout = 4000
  const provider = new JsonRpcProvider(request)
  const deadline = Date.now() + (wait ? 90_000 : 6000)
  try {
    if (Number((await provider.getNetwork()).chainId) !== LOCAL_CHAIN_ID) refuse('The local chain changed. Inspect the original transaction before retrying.')
    const deployment = await provider.getTransactionReceipt(record.deployment_tx)
    if (!deployment || !same(deployment.blockHash, record.deployment_block_hash) || !same(deployment.contractAddress, record.to)) refuse('The local deployment changed. Inspect your original transaction before retrying.')
    do {
      let hash = record.hash
      let receipt = hash ? await provider.getTransactionReceipt(hash) : null
      if (!receipt && Number.isSafeInteger(record.nonce) && await provider.getTransactionCount(record.from, 'latest') > record.nonce) {
        const latest = await provider.getBlockNumber()
        for (let height = latest; height >= Math.max(record.start_block, latest - 127); height--) {
          if (Date.now() >= deadline) return null
          const block = await provider.getBlock(height, true)
          const replacement = block?.prefetchedTransactions.find(tx => same(tx.from, record.from) && tx.nonce === record.nonce)
          if (replacement) { hash = replacement.hash; receipt = await provider.getTransactionReceipt(hash); break }
        }
      }
      if (receipt) {
        const tx = await provider.getTransaction(hash)
        if (!tx || !same(tx.from, record.from) || tx.nonce !== record.nonce) refuse('The receipt does not match the reviewed signer and nonce.')
        const sameIntent = same(tx.to, record.to) && tx.data === record.data && tx.value.toString() === record.value
        if (!sameIntent && hash === record.hash) refuse('The receipt does not match the reviewed transaction.')
        return { hash: receipt.hash, original_hash: record.hash, block: receipt.blockNumber,
          status: !sameIntent ? 'cancelled' : receipt.status === 1 ? 'confirmed' : 'reverted' }
      }
      if (!wait || Date.now() >= deadline) return null
      await new Promise(resolve => setTimeout(resolve, 1000))
    } while (true)
  } finally { provider.destroy() }
}

export async function sendPolicyTransaction({ ethereum, policy, account, action, onSubmitted = () => {} }) {
  if (!ethereum) refuse('Install and connect a browser wallet to sign transactions.')
  const { BrowserProvider, Contract, keccak256 } = await import('ethers')
  const provider = new BrowserProvider(ethereum)
  let submitted = null
  try {
    const accounts = await ethereum.request({ method: 'eth_accounts' })
    const network = await provider.getNetwork()
    if (!same(accounts?.[0], account)) refuse('The active wallet account changed. Review the signer and try again.')
    const blocked = policyActionGate(action, policy, account, network.chainId)
    if (blocked) refuse(blocked)
    const [code, receipt] = await Promise.all([provider.getCode(policy.address), provider.getTransactionReceipt(policy.deployment_tx)])
    if (code === '0x' || !same(keccak256(code), policy.code_hash) || !receipt || receipt.status !== 1
      || !same(receipt.contractAddress, policy.address) || !same(receipt.blockHash, policy.deployment_block_hash)) {
      refuse('The wallet and backend do not see the same deployment. Redeploy or refresh before signing.')
    }
    const signer = await provider.getSigner(account)
    const contract = new Contract(policy.address, POLICY_ABI, signer)
    const [state, insurer, client, premium, coverage, journey] = await Promise.all([
      contract.currentState(), contract.insurer(), contract.client(), contract.premium(), contract.coverageAmount(), contract.currentJourneyId(),
    ])
    if (!same(insurer, policy.insurer) || !same(client, policy.client)
      || premium.toString() !== policy.premium_wei || coverage.toString() !== policy.coverage_wei) {
      refuse('Policy participants or payment amounts changed. Refresh before signing.')
    }
    const fresh = { ...policy, state: ['Created', 'Funded', 'Transit', 'Settled', 'Completed'][Number(state)],
      vote_count: Number(await contract.voteCount(journey)) }
    const changed = policyActionGate(action, fresh, account, (await provider.getNetwork()).chainId)
    if (changed) refuse(changed)
    const options = { chainId: LOCAL_CHAIN_ID }
    if (action === 'fundEscrow') options.value = coverage
    if (action === 'payPremium') options.value = premium
    const request = await contract[action].populateTransaction(options)
    request.nonce = await signer.getNonce('pending')
    const startBlock = await provider.getBlockNumber()
    const currentAccounts = await ethereum.request({ method: 'eth_accounts' })
    if (!same(currentAccounts?.[0], account) || Number(await ethereum.request({ method: 'eth_chainId' })) !== LOCAL_CHAIN_ID) refuse('The signing account or network changed. Review again before sending.')
    submitted = { hash: null, from: account, to: policy.address, data: request.data, value: String(request.value || 0),
      deployment_tx: policy.deployment_tx, deployment_block_hash: policy.deployment_block_hash,
      nonce: request.nonce, start_block: startBlock, deployment_id: policy.deployment_id }
    onSubmitted(null, submitted)
    const hash = await signer.sendUncheckedTransaction(request)
    submitted = { ...submitted, hash }
    onSubmitted(hash, submitted)
    const confirmation = await reconcileLocalTransaction(submitted, true)
    if (!confirmation) throw Object.assign(new Error('Receipt pending'), { code: 'TIMEOUT' })
    if (confirmation.status !== 'confirmed') {
      const message = confirmation.status === 'cancelled' ? 'Your wallet replaced this request with a different transaction. The reviewed action was not confirmed.' : 'The transaction was mined but reverted. Refresh the policy before trying a new action.'
      throw Object.assign(new Error(message), { safeMessage: message, terminal: true })
    }
    return confirmation
  } catch (error) {
    if (error?.code === 4001 || error?.code === 'ACTION_REJECTED' || error?.code === 'INSUFFICIENT_FUNDS') error.terminal = true
    if (submitted && !error.terminal) {
      error.submitted = submitted
      error.safeMessage = 'The original transaction is not yet confirmed. Check its hash before retrying. Wallet replacements or cancellations can use a different hash.'
    }
    throw error
  } finally {
    provider.destroy()
  }
}
