export const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || 'http://127.0.0.1:5001').replace(/\/$/, '')

export async function fetchApi(path, signal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) controller.abort()
  const timeout = setTimeout(abort, 4000)
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, { signal: controller.signal })
    if (!response.ok) throw new Error(`API returned ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

// Schedule after completion so slow API responses cannot overlap newer polls.
export function startPolling(callback, delay, schedule = setTimeout, cancel = clearTimeout) {
  const controller = new AbortController()
  let timer
  const tick = async () => {
    try {
      await callback(controller.signal)
    } finally {
      if (!controller.signal.aborted) timer = schedule(tick, delay)
    }
  }
  void tick()
  return () => {
    controller.abort()
    cancel(timer)
  }
}
