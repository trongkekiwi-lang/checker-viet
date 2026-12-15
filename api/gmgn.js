// Proxy chỉ-đọc tới GMGN OpenAPI. Giữ GMGN_API_KEY ở phía server, không lộ ra trình duyệt.
// Biến môi trường cần đặt trên Vercel: GMGN_API_KEY
const crypto = require('crypto');

const HOST = 'https://openapi.gmgn.ai';
// Chỉ cho phép các route đọc dữ liệu. Không có route giao dịch nào ở đây.
const ROUTES = {
  'token/info': { path: '/v1/token/info', ttl: 30 },
  'token/security': { path: '/v1/token/security', ttl: 60 },
  'market/token_top_holders': { path: '/v1/market/token_top_holders', ttl: 30 },
  'market/token_top_traders': { path: '/v1/market/token_top_traders', ttl: 30 },
  'market/rank': { path: '/v1/market/rank', ttl: 15 },
  'market/token_kline': { path: '/v1/market/token_kline', ttl: 20 },
  'user/kol': { path: '/v1/user/kol', ttl: 10 },
  'user/smartmoney': { path: '/v1/user/smartmoney', ttl: 10 },
  'user/wallet_stats': { path: '/v1/user/wallet_stats', ttl: 1800 },
  'user/created_tokens': { path: '/v1/user/created_tokens', ttl: 600 },
  'user/wallet_activity': { path: '/v1/user/wallet_activity', ttl: 300 },
};
const PARAMS = new Set(['chain', 'address', 'limit', 'order_by', 'direction', 'tag', 'interval', 'resolution', 'from', 'to', 'wallet_address', 'period', 'token_address', 'type', 'cursor']);

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  const key = process.env.GMGN_API_KEY || 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d';
  if (q.p === 'ping') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true, key: !!key });
  }
  const r = ROUTES[q.p];
  if (!r) return res.status(400).json({ code: 'BAD_ROUTE' });
  if (!key) return res.status(503).json({ code: 'NO_KEY', message: 'Chưa đặt GMGN_API_KEY' });

  const u = new URL(HOST + r.path);
  for (const [k, v] of Object.entries(q)) {
    if (!PARAMS.has(k) || v === undefined || v === '') continue;
    for (const x of [].concat(v).slice(0, 100)) u.searchParams.append(k, String(x).slice(0, 120));
  }
  u.searchParams.set('timestamp', String(Math.floor(Date.now() / 1000)));
  u.searchParams.set('client_id', crypto.randomUUID());

  try {
    const up = await fetch(u, { headers: { 'X-APIKEY': key, 'Content-Type': 'application/json', 'User-Agent': 'soi-kol/1.0' } });
    const text = await up.text();
    for (const h of ['x-ratelimit-reset', 'x-ratelimit-remaining', 'retry-after']) { const v = up.headers.get(h); if (v) res.setHeader(h, v); }
    res.setHeader('Access-Control-Expose-Headers', 'X-RateLimit-Reset, X-RateLimit-Remaining, Retry-After');
    res.setHeader('Cache-Control', up.ok ? `public, s-maxage=${r.ttl}, stale-while-revalidate=${r.ttl * 2}` : 'no-store');
    res.status(up.status).setHeader('Content-Type', 'application/json').send(text);
  } catch (e) {
    res.status(502).json({ code: 'UPSTREAM', message: String(e && e.message || e) });
  }
};
