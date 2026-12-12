// Small JSON-over-HTTPS helper for the search engine adapters.
// Credentials written into the URL (https://user:pass@host, as Bonsai and
// some hosts give them) are moved into a Basic Authorization header.
function client(rawUrl, headers = {}) {
  const u = new URL(rawUrl);
  const auth = { ...headers };
  if (u.username && !auth.Authorization) {
    auth.Authorization = 'Basic ' + Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64');
  }
  u.username = ''; u.password = '';
  const base = u.toString().replace(/\/$/, '');

  return async function call(method, path, body, { timeout = 10000, ndjson = false, okStatuses = [] } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: { ...auth, ...(body != null ? { 'Content-Type': ndjson ? 'application/x-ndjson' : 'application/json' } : {}) },
      body: body == null ? undefined : ndjson ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok && !okStatuses.includes(res.status)) {
      const msg = data?.message || data?.error?.reason || data?.error?.type || (typeof data === 'string' ? data.slice(0, 200) : res.statusText);
      const err = new Error(`${method} ${path} → ${res.status} ${msg}`);
      err.status = res.status;
      err.code = data?.code || data?.error?.type;
      throw err;
    }
    return { status: res.status, data };
  };
}

module.exports = { client };
