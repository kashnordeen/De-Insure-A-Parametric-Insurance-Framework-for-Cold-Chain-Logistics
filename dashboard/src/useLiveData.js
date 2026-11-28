import { useEffect, useState } from 'react'
import { fetchApi, startPolling } from './polling.js'
import { normalizeTelemetry } from './telemetry.js'

const offline = () => normalizeTelemetry({ online: false })
export default function useLiveData() {
  const [data, setData] = useState({ apiOnline: null, reading: offline(), health: {}, decision: {}, policy: { loading: true }, records: [], events: [], eventsAvailable: false })
  useEffect(() => {
    const live = startPolling(async signal => {
      const results = await Promise.allSettled(['/health', '/telemetry', '/decision'].map(path => fetchApi(path, signal)))
      if (signal.aborted) return
      setData(previous => ({ ...previous,
        apiOnline: results[0].status === 'fulfilled',
        health: results[0].status === 'fulfilled' ? results[0].value : {},
        reading: results[1].status === 'fulfilled' ? normalizeTelemetry(results[1].value) : offline(),
        decision: results[2].status === 'fulfilled' ? results[2].value : {},
      }))
    }, 1000)
    const policy = startPolling(async signal => {
      let next = { connected: false }
      try { next = await fetchApi('/contract', signal) } catch { /* Clear stale contract state on failure. */ }
      if (!signal.aborted) setData(previous => ({ ...previous, policy: next }))
    }, 3000)
    const history = startPolling(async signal => {
      const [records, events] = await Promise.allSettled(['/history?limit=180', '/events'].map(path => fetchApi(path, signal)))
      if (signal.aborted) return
      setData(previous => ({ ...previous,
        records: records.status === 'fulfilled' && Array.isArray(records.value.records) ? records.value.records : [],
        events: events.status === 'fulfilled' && Array.isArray(events.value.events) ? events.value.events : [],
        eventsAvailable: events.status === 'fulfilled' && events.value.available !== false,
      }))
    }, 5000)
    return () => { live(); policy(); history() }
  }, [])
  return data
}
