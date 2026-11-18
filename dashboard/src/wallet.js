export function walletNetworkLabel(chainId) {
  const names = {
    1: 'Ethereum Mainnet', 31337: 'Hardhat Localhost', 421614: 'Arbitrum Sepolia',
    80002: 'Polygon Amoy', 11155111: 'Ethereum Sepolia',
  }
  return names[String(chainId)] || `Chain ${chainId}`
}

export async function readWallet(ethereum, requestAccess = false) {
  if (!ethereum) throw new Error('Install a wallet extension to connect an account')
  const accounts = await ethereum.request({ method: requestAccess ? 'eth_requestAccounts' : 'eth_accounts' })
  if (!accounts?.length) return null
  const { BrowserProvider, formatEther } = await import('ethers')
  const provider = new BrowserProvider(ethereum)
  try {
    const [balance, network] = await Promise.all([provider.getBalance(accounts[0]), provider.getNetwork()])
    return { address: accounts[0], balance: Number(formatEther(balance)).toFixed(3), network: walletNetworkLabel(network.chainId) }
  } finally {
    provider.destroy()
  }
}
