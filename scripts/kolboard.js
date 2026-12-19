// Builds data/kolboard.json: the KOL leaderboard, scored slowly and politely against GMGN's
// free-tier rate limit (5 weight per window, wallet_stats costs 5). Runs in a GitHub Action every
// few hours, so visitors read a static file and never hit GMGN for the board.
// Roster: public KOL wallets (data/kols-base.json) + KOLs seen in GMGN's KOL feed + GMGN
// "renowned" traders on the hottest tokens + everyone already on the last board.
// Wallets of the same X handle are merged into one row.
// Usage: node scripts/kolboard.js [minutes]
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data/kolboard.json');
const BASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/kols-base.json'), 'utf8'));
const PREV = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { rows: [], wallets: {} };

const HOST = 'https://openapi.gmgn.ai';
const STATS_TTL = 5 * 36e5;           // re-score a wallet at most every 5h
const ROSTER_TTL = 0;
const BUDGET = (+process.argv[2] || 20) * 60e3;
const GAP = 300;                      // pacing is driven by GMGN's rate-limit headers in gm()

const MEM = { stats: new Map(Object.entries(PREV.wallets || {})), extra: new Map(), rosterAt: 0, banUntil: 0 };
for (const r of PREV.rows || []) for (const a of r.wallets || []) if (!BASE.some(k => k.a === a)) MEM.extra.set(a, { a, tw: r.name.replace(/^@/, ''), av: r.av, src: 'gmgn' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WEIGHT = { '/v1/user/wallet_stats': 5, '/v1/user/wallet_activity': 3, '/v1/market/token_kline': 3 };
async function gm(path, q, key, retry = 1) {
  if (Date.now() < MEM.banUntil) await sleep(MEM.banUntil - Date.now());
  // GMGN free tier: bucket of 5 weight; wait for the refill instead of tripping a ban
  const need = WEIGHT[path] || 2;
  if (MEM.rem != null && MEM.rem < need && Date.now() < MEM.reset) await sleep(MEM.reset - Date.now() + 400);
  const u = new URL(HOST + path);
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, String(v));
  u.searchParams.set('timestamp', String(Math.floor(Date.now() / 1000)));
  u.searchParams.set('client_id', crypto.randomUUID());
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 12000);
  try {
    const r = await fetch(u, { headers: { 'X-APIKEY': key, 'User-Agent': 'degen-eye/1.0' }, signal: ac.signal });
    const j = await r.json().catch(() => ({}));
    const rem = r.headers.get('x-ratelimit-remaining'), rs = r.headers.get('x-ratelimit-reset');
    if (rem != null) MEM.rem = +rem; if (rs) MEM.reset = +rs * 1000; else if (rem != null && +rem < 5) MEM.reset = Date.now() + 30e3;
    if (process.env.KB_DEBUG) console.error(path, r.status, j.code, j.error || j.message, rem, rs && (+rs * 1000 - Date.now()));
    if (r.status === 429 || j.code === 429) {
      const until = (j.reset_at ? j.reset_at * 1000 : Date.now() + 5e3) + 500;
      if (j.error !== 'RATE_LIMIT_BANNED' && retry > 0) { if (process.env.KB_DEBUG) console.error('limit, waiting', Math.round((until - Date.now()) / 1000), 's'); await sleep(Math.max(0, until - Date.now())); return gm(path, q, key, retry - 1); }
      MEM.banUntil = Math.max(until, Date.now() + 60e3) + 30e3;   // back off a bit past the ban
      if (process.env.KB_DEBUG) console.error('ban, waiting', Math.round((MEM.banUntil - Date.now()) / 1000), 's');
      if (retry > 0) return gm(path, q, key, retry - 1);
      throw new Error('BANNED');
    }
    if (!r.ok || (j.code && j.code !== 0)) throw new Error(j.message || String(r.status));
    return j.data;
  } finally { clearTimeout(t); }
}
const listOf = d => Array.isArray(d) ? d : (d && (d.list || d.rank || Object.values(d).find(Array.isArray))) || [];

function addExtra(a, tw, av, name) {
  if (!a || !tw) return;
  const o = MEM.extra.get(a) || { a, tw: tw.replace(/^@/, ''), src: 'gmgn' };
  if (av) o.av = av; if (name) o.name = name;
  MEM.extra.set(a, o);
}

async function discover(key, until) {
  if (Date.now() - MEM.rosterAt < ROSTER_TTL) return;
  MEM.rosterAt = Date.now();
  try {
    for (const x of listOf(await gm('/v1/user/kol', { chain: 'sol', limit: 100 }, key))) addExtra(x.maker, x.maker_info?.twitter_username, x.maker_info?.avatar, x.maker_info?.twitter_name);
    await sleep(GAP);
    for (const x of listOf(await gm('/v1/user/smartmoney', { chain: 'sol', limit: 100 }, key))) if ((x.maker_info?.tags || []).includes('kol')) addExtra(x.maker, x.maker_info?.twitter_username, x.maker_info?.avatar, x.maker_info?.twitter_name);
    await sleep(GAP);
    const hot = listOf(await gm('/v1/market/rank', { chain: 'sol', interval: '1h', limit: 8 }, key)).map(x => x.address).filter(Boolean);
    for (const ca of hot) {
      if (Date.now() > until - BUDGET / 2) break;    // keep most of the budget for scoring
      await sleep(GAP);
      for (const x of listOf(await gm('/v1/market/token_top_traders', { chain: 'sol', address: ca, tag: 'renowned', limit: 100 }, key))) addExtra(x.address || x.wallet_address, x.twitter_username, x.avatar, x.twitter_name || x.name);
    }
  } catch (e) { /* partial roster is fine */ }
}

function roster() {
  const m = new Map();
  for (const k of BASE) m.set(k.a, { ...k });
  for (const k of MEM.extra.values()) m.set(k.a, { ...(m.get(k.a) || {}), ...k });
  return [...m.values()];
}

function merge(list) {
  const by = new Map();
  for (const k of list) {
    const st = MEM.stats.get(k.a); if (!st || !st.s) continue;
    const s = st.s, p = s.pnl_stat || {};
    const h = k.tw.toLowerCase();
    const o = by.get(h) || { tw: s.tw || k.tw, av: s.av || k.av || '', fans: s.fans || 0, wallets: [], pnl: 0, cost: 0, n: 0, wins: 0, x5: 0, holdW: 0, last: 0, addr: k.a, topN: -1 };
    const n = +p.token_num || 0;
    o.wallets.push(k.a);
    o.pnl += +s.realized_profit || 0; o.cost += +s.total_cost || 0; o.n += n;
    o.wins += (+p.winrate || 0) * n; o.x5 += +p.pnl_gt_5x_num || 0; o.holdW += (+p.avg_holding_period || 0) * n;
    o.last = Math.max(o.last, +s.last_timestamp || 0);
    if (n > o.topN) { o.topN = n; o.addr = k.a; }
    if (!o.av && (s.av || k.av)) o.av = s.av || k.av;
    o.fans = Math.max(o.fans, +s.fans || 0);
    by.set(h, o);
  }
  return [...by.values()].map(o => ({
    addr: o.addr, wallets: o.wallets, name: '@' + o.tw, av: o.av, t: Date.now(),
    s: { realized_profit: o.pnl, total_cost: o.cost, last_timestamp: o.last, tw: o.tw, av: o.av, fans: o.fans,
      pnl_stat: { token_num: o.n, winrate: o.n ? o.wins / o.n : 0, pnl_gt_5x_num: o.x5, avg_holding_period: o.n ? o.holdW / o.n : 0 } },
  }));
}

async function main() {
  const key = process.env.GMGN_API_KEY || 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d';
  const until = Date.now() + BUDGET;
  await discover(key, until);
  const list = roster();
  const todo = list.filter(k => { const s = MEM.stats.get(k.a); return !s || Date.now() - s.t > STATS_TTL; })
    .sort((a, b) => (MEM.stats.has(a.a) ? 1 : 0) - (MEM.stats.has(b.a) ? 1 : 0) || (a.src === 'gmgn' ? 1 : 0) - (b.src === 'gmgn' ? 1 : 0) || (MEM.stats.get(a.a)?.t || 0) - (MEM.stats.get(b.a)?.t || 0));
  let scored = 0;
  for (const k of todo) {
    if (Date.now() > until) break;
    try {
      const d = await gm('/v1/user/wallet_stats', { chain: 'sol', wallet_address: k.a, period: '7d' }, key);
      const s = Array.isArray(d) ? d[0] : d;
      MEM.stats.set(k.a, { t: Date.now(), s: s ? { realized_profit: s.realized_profit, total_cost: s.total_cost, pnl_stat: s.pnl_stat, last_timestamp: s.last_timestamp, tw: s.common?.twitter_username, av: s.common?.avatar, fans: s.common?.twitter_fans_num } : null });
      scored++;
      if (process.env.KB_DEBUG) console.error('scored', scored, '/', todo.length, k.tw);
    } catch (e) { if (e.message === 'BANNED') continue; }
    await sleep(GAP);
  }
  const rows = merge(list);
  const wallets = Object.fromEntries([...MEM.stats].filter(([a]) => list.some(k => k.a === a)));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ at: Date.now(), roster: list.length, handles: new Set(list.map(k => k.tw.toLowerCase())).size, pending: list.filter(k => !MEM.stats.has(k.a)).length, rows, wallets }));
  console.log(`kolboard: ${rows.length} KOLs, scored ${scored} wallets this run, roster ${list.length}`);
}
main().catch(e => { console.error(e); process.exit(1); });
