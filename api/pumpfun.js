// /api/pumpfun — đọc Callouts từ API chính thức của Pump.fun (https://api.pump.fun/v1, docs.pump.fun).
// Key lấy miễn phí ở developers.pump.fun, đặt vào biến môi trường PUMPFUN_API_KEY trên Vercel.
// Key chỉ nằm ở server: Pump.fun chặn mọi request có Origin trình duyệt của trang khác.
// Chỉ có các route đọc dưới đây, kèm cache CDN để không vượt giới hạn 2 request/giây, 50.000/ngày.
const BASE = 'https://api.pump.fun/v1';
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ID = /^[A-Za-z0-9_-]{6,64}$/;

const ROUTES = {
  feed: q => ({ path: '/home-feed/new', qs: { limit: lim(q.limit, 50), ...(q.cursor ? { cursor: String(q.cursor).slice(0, 200) } : {}) }, ttl: 15 }),
  coin: q => ADDR.test(q.mint || '') ? { path: `/callout/coin/${q.mint}`, qs: { limit: lim(q.limit, 50) }, ttl: 60 } : null,
  lb: q => ({ path: '/callout-leaderboard', qs: { period: q.period === '1m' ? '1m' : '1w', limit: lim(q.limit, 50) }, ttl: 300 }),
  stats: q => (ADDR.test(q.addr || '') || ID.test(q.addr || '')) ? { path: `/users/${q.addr}/callout-stats`, qs: {}, ttl: 300 } : null,
  list: q => (ADDR.test(q.addr || '') || ID.test(q.addr || '')) ? { path: `/callout/list/${q.addr}`, qs: { sortBy: 'TIMESTAMP', sortOrder: 'desc', limit: lim(q.limit, 30) }, ttl: 120 } : null,
};
function lim(v, d) { const n = Math.floor(+v); return String(n >= 1 && n <= 100 ? n : d); }

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  const key = process.env.PUMPFUN_API_KEY || '';
  if (q.p === 'ping') { res.setHeader('Cache-Control', 'public, s-maxage=60'); return res.status(200).json({ ok: true, configured: !!key }); }
  if (!key) { res.setHeader('Cache-Control', 'public, s-maxage=60'); return res.status(200).json({ ok: false, configured: false }); }
  const mk = ROUTES[q.p];
  const r = mk && mk(q);
  if (!r) return res.status(400).json({ ok: false, error: 'BAD_ROUTE' });
  const url = `${BASE}${r.path}${Object.keys(r.qs).length ? '?' + new URLSearchParams(r.qs) : ''}`;
  try {
    const up = await fetch(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(9000) });
    const text = await up.text();
    let data; try { data = JSON.parse(text); } catch (e) { data = null; }
    ['x-ratelimit-remaining', 'x-ratelimit-limit'].forEach(h => { const v = up.headers.get(h); if (v) res.setHeader(h, v); });
    if (!up.ok || !data) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(up.status === 429 ? 429 : 502).json({ ok: false, status: up.status, error: (data && (data.error || data.message)) || text.slice(0, 200) });
    }
    res.setHeader('Cache-Control', `public, s-maxage=${r.ttl}, stale-while-revalidate=${r.ttl * 4}`);
    return res.status(200).json({ ok: true, data });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ ok: false, error: String(e && e.message || e) });
  }
};
