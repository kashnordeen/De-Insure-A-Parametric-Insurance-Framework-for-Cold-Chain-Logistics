// Public transaction intent only; never wallet credentials, tokens, or signatures.
const key = 'deinsure.unresolved-local-transactions.v1'
const hash = value => typeof value === 'string' && /^0x[\da-f]{64}$/i.test(value)
const address = value => typeof value === 'string' && /^0x[\da-f]{40}$/i.test(value)
const identity = value => typeof value === 'string' && /^[\da-f]{64}$/i.test(value)
function availableStorage(storage) {
  if (storage) return storage
  try { return globalThis.sessionStorage } catch { return null }
}
function records(storage) {
  try {
    const text = storage?.getItem(key)
    if (!text || text.length > 65_536) return {}
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch { return {} }
}
export function loadUnresolved(id, storage) {
  storage = availableStorage(storage)
  if (!identity(id)) return null
  const record = records(storage)[id]
  return record && (record.hash === null || hash(record.hash)) && address(record.from) && address(record.to)
    && hash(record.deployment_tx) && hash(record.deployment_block_hash)
    && Number.isSafeInteger(record.nonce) && record.nonce >= 0
    && Number.isSafeInteger(record.start_block) && record.start_block >= 0
    && typeof record.data === 'string' && /^0x[\da-f]*$/i.test(record.data) && record.data.length <= 1024
    && typeof record.value === 'string' && /^\d{1,78}$/.test(record.value)
    ? { ...record, deployment_id: id } : null
}
export function saveUnresolved(id, record, storage) {
  if (!identity(id)) return false
  try {
    storage = availableStorage(storage)
    const next = records(storage)
    if (Object.keys(next).length >= 8 && !next[id]) return false
    next[id] = record
    storage.setItem(key, JSON.stringify(next))
    return true
  } catch { return false }
}
export function clearUnresolved(id, storage) {
  try {
    storage = availableStorage(storage)
    const next = records(storage)
    delete next[id]
    storage?.setItem(key, JSON.stringify(next))
  } catch { /* The terminal on-chain outcome is still visible in component state. */ }
}
