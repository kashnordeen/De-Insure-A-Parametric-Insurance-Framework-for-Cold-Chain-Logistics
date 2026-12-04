export async function accessRequest(path, body, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(abort, 12000);
  try {
    const response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal,
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('The access service is unavailable. Please retry.'); }
    if (!response.ok) {
      const failure = new Error(data.message || 'The request could not be completed. Please retry.');
      failure.status = response.status;
      throw failure;
    }
    return data;
  } catch (failure) {
    if (failure.name === 'AbortError' && !signal?.aborted) throw new Error('The service took too long to respond. Please retry.');
    throw failure;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}
