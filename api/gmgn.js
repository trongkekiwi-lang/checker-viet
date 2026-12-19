// Read-only proxy to GMGN OpenAPI. Keeps GMGN keys server-side and rotates between them:
// when one key is rate-limited or banned it moves to the next.
// Vercel env vars: GMGN_API_KEYS (comma-separated, any number of keys) and/or GMGN_API_KEY
const crypto = require('crypto');

const HOST = 'https://openapi.gmgn.ai';
// Read-only routes only. No trading routes here.
const ROUTES = {
  'token/info': { path: '/v1/token/info', ttl: 90 },
  'token/security': { path: '/v1/token/security', ttl: 600 },
  'market/token_top_holders': { path: '/v1/market/token_top_holders', ttl: 120 },
  'market/token_top_traders': { path: '/v1/market/token_top_traders', ttl: 180 },
  'market/rank': { path: '/v1/market/rank', ttl: 15 },
  'market/token_kline': { path: '/v1/market/token_kline', ttl: 20 },
  'user/kol': { path: '/v1/user/kol', ttl: 10 },
  'user/smartmoney': { path: '/v1/user/smartmoney', ttl: 10 },
  'user/wallet_stats': { path: '/v1/user/wallet_stats', ttl: 1800 },
  'user/created_tokens': { path: '/v1/user/created_tokens', ttl: 600 },
  'user/wallet_activity': { path: '/v1/user/wallet_activity', ttl: 300 },
};
const PARAMS = new Set(['chain', 'address', 'limit', 'order_by', 'direction', 'tag', 'interval', 'resolution', 'from', 'to', 'wallet_address', 'period', 'token_address', 'type', 'cursor']);

const KEYLIST = [...new Set([...(process.env.GMGN_API_KEYS || '').split(','), process.env.GMGN_API_KEY || '', 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d'].map(s => s.trim()).filter(Boolean))];
const KS = global.__gmKeys || (global.__gmKeys = { ban: {}, i: 0 });
// next key that isn't cooling down, round robin so load spreads over all keys
function pickKey(skip) {
  for (let n = 0; n < KEYLIST.length; n++) {
    const k = KEYLIST[(KS.i + n) % KEYLIST.length];
    if (skip.has(k) || Date.now() < (KS.ban[k] || 0)) continue;
    KS.i = (KS.i + n + 1) % KEYLIST.length;
    return k;
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  if (q.p === 'ping') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, key: KEYLIST.length > 0, keys: KEYLIST.length, cooling: KEYLIST.filter(k => Date.now() < (KS.ban[k] || 0)).length });
  }
  const r = ROUTES[q.p];
  if (!r) return res.status(400).json({ code: 'BAD_ROUTE' });

  const u = new URL(HOST + r.path);
  for (const [k, v] of Object.entries(q)) {
    if (!PARAMS.has(k) || v === undefined || v === '') continue;
    for (const x of [].concat(v).slice(0, 100)) u.searchParams.append(k, String(x).slice(0, 120));
  }
  const tried = new Set();
  try {
    for (;;) {
      const key = pickKey(tried);
      if (!key) {
        const next = Math.min(...KEYLIST.map(k => KS.ban[k] || 0));
        res.setHeader('Cache-Control', 'no-store');
        return res.status(429).json({ code: 429, error: 'ALL_KEYS_LIMITED', reset_at: Math.ceil(next / 1000), keys: KEYLIST.length });
      }
      tried.add(key);
      u.searchParams.set('timestamp', String(Math.floor(Date.now() / 1000)));
      u.searchParams.set('client_id', crypto.randomUUID());
      const up = await fetch(u, { headers: { 'X-APIKEY': key, 'Content-Type': 'application/json', 'User-Agent': 'soi-kol/1.0' } });
      const text = await up.text();
      if (up.status === 429) {
        let j = {}; try { j = JSON.parse(text); } catch (e) {}
        const until = (j.reset_at ? j.reset_at * 1000 : Date.now() + 30e3) + 1000;
        KS.ban[key] = j.error === 'RATE_LIMIT_BANNED' ? Math.max(until, Date.now() + 60e3) : until;
        continue;                                   // try the next key
      }
      res.setHeader('X-Gmgn-Keys', String(KEYLIST.length));
      res.setHeader('Access-Control-Expose-Headers', 'X-Gmgn-Keys');
      res.setHeader('Cache-Control', up.ok ? `public, s-maxage=${r.ttl}, stale-while-revalidate=${r.ttl * 2}` : 'no-store');
      return res.status(up.status).setHeader('Content-Type', 'application/json').send(text);
    }
  } catch (e) {
    res.status(502).json({ code: 'UPSTREAM', message: String(e && e.message || e) });
  }
};
