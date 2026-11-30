import { createHmac, createHash } from 'node:crypto';

/**
 * A signed client for the Bot Gateway (docs/BOT_CONTRACT.md). The signature covers the time, the
 * method, the path without its query string, and the hash of the body.
 */
export function createGateway({ api, botId, apiKey, secret, fetchImpl = fetch }) {
  const base = api.replace(/\/$/, '');
  async function call(method, path, body) {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const timestamp = String(Date.now());
    const full = `/api/bot/v1${path}`;
    const canonical = [
      timestamp,
      method,
      full.split('?')[0],
      createHash('sha256').update(raw).digest('hex'),
    ].join('\n');
    const res = await fetchImpl(`${base}${full}`, {
      method,
      headers: {
        'x-bot-id': botId,
        'x-bot-key': apiKey,
        'x-timestamp': timestamp,
        'x-signature': createHmac('sha256', secret).update(canonical).digest('hex'),
        ...(raw ? { 'content-type': 'application/json' } : {}),
      },
      body: raw || undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`${method} ${path} -> ${res.status} ${json.error?.message ?? ''}`);
      err.status = res.status;
      err.code = json.error?.code;
      throw err;
    }
    return json;
  }
  return { get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b) };
}
