import { createRecordedApi } from './recorded-api.js';
export { mapCustomers, incidentEvidence } from './customer-data.js';

export function createApi(mock = false, options = {}) {
  if (mock) return createRecordedApi(options);
  return async (path, body) => {
    if (!path.startsWith('/')) path = '/api/' + path;
    let response;
    try {
      response = await fetch(path, {
        method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(180_000),
      });
    } catch { throw new Error('The demo did not respond. Reload status before trying again.'); }
    let result;
    try { result = await response.json(); }
    catch { throw new Error('The demo returned an unreadable response. Reload customer status.'); }
    if (!response.ok) throw Object.assign(new Error(result.message || result.error || `HTTP ${response.status}`), { code: result.code });
    return result;
  };
}
