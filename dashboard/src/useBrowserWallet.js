import { useCallback, useEffect, useRef, useState } from 'react'
import { readWallet } from './wallet.js'
import { switchLocalChain, walletError } from './walletTransactions.js'

export default function useBrowserWallet() {
  const [wallet, setWallet] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const epoch = useRef(0)
  const pending = useRef(false)
  const disconnected = useRef(false)
  const refresh = useCallback(async (request = false) => {
    const id = ++epoch.current
    try {
      const value = await readWallet(window.ethereum, request)
      const chainId = value ? Number(await window.ethereum.request({ method: 'eth_chainId' })) : null
      if (id === epoch.current) { setWallet(value ? { ...value, chainId } : null); setError('') }
    } catch (failure) {
      if (id === epoch.current) { setWallet(null); if (request) setError(walletError(failure)) }
    }
  }, [])
  useEffect(() => {
    const ethereum = window.ethereum
    if (!ethereum) return
    void refresh()
    const changed = () => { ++epoch.current; setWallet(null); if (!disconnected.current) void refresh() }
    const lost = () => { ++epoch.current; setWallet(null) }
    ethereum.on?.('accountsChanged', changed)
    ethereum.on?.('chainChanged', changed)
    ethereum.on?.('disconnect', lost)
    return () => {
      ++epoch.current
      ethereum.removeListener?.('accountsChanged', changed)
      ethereum.removeListener?.('chainChanged', changed)
      ethereum.removeListener?.('disconnect', lost)
    }
  }, [refresh])
  const act = async action => {
    if (pending.current) return
    pending.current = true; setBusy(true); setError('')
    try {
      if (!window.ethereum) throw { safeMessage: 'No browser wallet detected. Open this dashboard in a browser with your wallet extension.' }
      disconnected.current = false
      if (action === 'switch') await switchLocalChain(window.ethereum)
      await refresh(action === 'connect')
    } catch (failure) { setError(walletError(failure)) }
    finally { pending.current = false; setBusy(false) }
  }
  return { wallet, busy, error, connect: () => act('connect'), switchChain: () => act('switch'), refresh,
    disconnect: () => { disconnected.current = true; ++epoch.current; setWallet(null); setError('') } }
}
