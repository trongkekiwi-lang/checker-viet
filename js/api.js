/* Degen Eye api — every network call lives here */
const CH = { solana: 'Solana', bsc: 'BSC', robinhood: 'Robinhood' };
const GC = { solana: 'sol', bsc: 'bsc', robinhood: 'robinhood' };          // GMGN chain names
// block explorers per chain (wallet and token links point here, not GMGN)
const EXP = {
  solana: { addr: 'https://solscan.io/account/', token: 'https://solscan.io/token/', name: 'Solscan' },
  bsc: { addr: 'https://bscscan.com/address/', token: 'https://bscscan.com/token/', name: 'BscScan' },
  robinhood: { addr: 'https://explorer.chain.robinhood.com/address/', token: 'https://explorer.chain.robinhood.com/token/', name: 'Robinhood Explorer' },
};
const expAddr = (chain, a) => (EXP[chain] || EXP.solana).addr + a;
const expToken = (chain, a) => (EXP[chain] || EXP.solana).token + a;
const expName = chain => (EXP[chain] || EXP.solana).name;
const GT_NET = { solana: 'solana', bsc: 'bsc', robinhood: 'robinhood' };
const GP_CHAIN = { bsc: '56' };                                               // GoPlus EVM
const DS = 'https://api.dexscreener.com';
const SKIP_SYM = new Set(['SOL', 'WSOL', 'USDC', 'USDT', 'WBNB', 'BNB', 'ETH', 'WETH', 'BUSD', 'USD1', 'FDUSD', 'WBTC', 'EURC', 'USDS', 'PYUSD', 'CBBTC', 'JITOSOL', 'MSOL', 'BTCB']);
const KEYS = ld('soi.keys', {});

async function J(url, opt = {}, ms = 15000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

/* ---------- GMGN OpenAPI (called straight from the browser, GMGN allows CORS) ---------- */
const GMGN = {
  key: KEYS.gmgn || 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d',
  host: 'https://openapi.gmgn.ai',
  // rate limit weights per GMGN docs; Free tier: 5 points/s, max 5
  W: { '/v1/token/info': 1, '/v1/token/security': 1, '/v1/market/token_top_holders': 5, '/v1/market/rank': 4, '/v1/user/kol': 1, '/v1/user/smartmoney': 1, '/v1/user/wallet_stats': 5, '/v1/user/created_tokens': 2, '/v1/user/wallet_activity': 3, '/v1/user/wallet_token_balance': 1, '/v1/callout/global': 3, '/v1/callout/get_record': 3, '/v1/market/token_top_traders': 5 },
  rate: 1.5, cap: 5.4, tokens: 0, at: Date.now(),     // slower than 5/s and synced to X-RateLimit-Remaining to avoid the 30s penalty
  q: [], busy: false, ok: null, banUntil: 0, directBan: 0, proxyBan: 0,
};
/* remember a GMGN ban across reloads: hitting a banned key again only makes the ban longer */
try { GMGN.directBan = +localStorage.getItem('soi.gmban') || 0; } catch (e) {}
// banUntil = no way to reach GMGN at all (direct key limited and the backup-key proxy is limited or unavailable)
const gmBanned = () => Date.now() < GMGN.banUntil;
const gmProxyUsable = () => GMGN.proxy !== false && !KEYS.gmgn && Date.now() >= GMGN.proxyBan;
/* On Vercel, background calls (hot board, KOL feed, smart money, KOL scoring) go through /api/gmgn with CDN cache,
 * so many visitors still cost one GMGN call. CA scans call GMGN directly for speed. */
// every read-only route the proxy serves (it rotates backup keys), used once our direct key is limited
const PROXY_ANY = new Set(['/v1/token/info', '/v1/token/security', '/v1/market/token_top_holders', '/v1/market/token_top_traders', '/v1/market/rank', '/v1/market/token_kline', '/v1/user/kol', '/v1/user/smartmoney', '/v1/user/wallet_stats', '/v1/user/created_tokens', '/v1/user/wallet_activity']);
const PROXY_OK = new Set(['/v1/market/rank', '/v1/user/kol', '/v1/user/smartmoney', '/v1/user/wallet_stats', '/v1/user/created_tokens', '/v1/user/wallet_activity']);
GMGN.proxy = /^https?:$/.test(location.protocol) && !/^(localhost|127\.|soi\.test)/.test(location.hostname) ? null : false;   // null = not tried yet
const proxyUrl = (path, qs) => { const q = new URLSearchParams(qs); q.delete('timestamp'); q.delete('client_id'); q.set('p', path.replace('/v1/', '')); return '/api/gmgn?' + q; };
/* prio: 0 = CA scan (priority), 1 = background (board, KOL feed) */
/* response cache per token / wallet: reopening a token or a retry doesn't spend rate limit again */
const GM_TTL = { '/v1/token/info': 120, '/v1/token/security': 900, '/v1/market/token_top_holders': 120, '/v1/market/token_top_traders': 180, '/v1/user/created_tokens': 1800, '/v1/user/wallet_stats': 1800, '/v1/user/wallet_activity': 300 };
const GMC = { mem: new Map(), disk: ld('soi.gmc', {}) };
const gmKey = (path, params) => path + '?' + Object.keys(params).sort().map(k => k + '=' + [].concat(params[k]).join(',')).join('&');
function gmCacheGet(k, ttl) {
  const e = GMC.mem.get(k) || GMC.disk[k];
  return e && Date.now() - e.t < ttl * 1000 ? e.d : undefined;
}
function gmCachePut(k, d) {
  const e = { t: Date.now(), d }; GMC.mem.set(k, e);
  try {
    const txt = JSON.stringify(d); if (txt.length > 120000) return;            // big lists stay in memory only
    GMC.disk[k] = e;
    const ks = Object.keys(GMC.disk); if (ks.length > 60) ks.sort((a, b) => GMC.disk[a].t - GMC.disk[b].t).slice(0, ks.length - 60).forEach(x => delete GMC.disk[x]);
    sv('soi.gmc', GMC.disk);
  } catch (e2) { GMC.disk = {}; try { sv('soi.gmc', {}); } catch (e3) {} }
}
function gm(path, params = {}, prio = 0, body = null) {
  const ttl = !body && GM_TTL[path], ck = ttl && gmKey(path, params);
  if (ttl) { const hit = gmCacheGet(ck, ttl); if (hit !== undefined) return Promise.resolve(hit); }
  if (gmBanned()) return Promise.reject(new Error('GMGN rate-limited our key until ' + new Date(GMGN.banUntil).toLocaleTimeString('en-US')));
  return new Promise((res0, rej) => {
    const res = d => { if (ck && d != null) gmCachePut(ck, d); res0(d); };
    GMGN.q.push({ path, params, prio, res, rej, body });
    GMGN.q.sort((a, b) => a.prio - b.prio);
    gmPump();
  });
}
async function gmPump() {
  if (GMGN.busy) return; GMGN.busy = true;
  try {
    while (GMGN.q.length) {
      const job = GMGN.q.shift();
      if (gmBanned()) { job.rej(new Error('GMGN rate-limited our key')); continue; }
      const w = Math.min(GMGN.cap, GMGN.W[job.path] || 1);
      for (;;) {
        const now = Date.now();
        GMGN.tokens = Math.min(GMGN.cap, GMGN.tokens + (now - GMGN.at) / 1000 * GMGN.rate); GMGN.at = now;
        if (GMGN.tokens >= w + 0.4) { GMGN.tokens -= w; break; }
        await sleep((w + 0.4 - GMGN.tokens) / GMGN.rate * 1000 + 40);
      }
      gmRun(job, w);
    }
  } finally { GMGN.busy = false; }
}
async function gmRun(job, w, tries = 0) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(job.params)) [].concat(v).forEach(x => qs.append(k, x));
  qs.set('timestamp', Math.floor(Date.now() / 1000));
  qs.set('client_id', crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  try {
    let r = null;
    const directOut = Date.now() < GMGN.directBan;
    if (!job.body && gmProxyUsable() && PROXY_ANY.has(job.path) && ((job.prio === 1 && PROXY_OK.has(job.path)) || directOut)) {
      try {
        r = await fetch(proxyUrl(job.path, qs));
        if (!(r.headers.get('content-type') || '').includes('json')) { GMGN.proxy = false; r = null; } else if (r.status === 400 || r.status >= 500) r = null; else GMGN.proxy = true;
        if (r && r.status === 429) {                       // every backup key is cooling down too
          const pj = await r.clone().json().catch(() => ({}));
          GMGN.proxyBan = Math.max(Date.now() + 15e3, (+pj.reset_at || 0) * 1000);
          r = null;
        }
      } catch (e) { GMGN.proxy = false; r = null; }
    }
    if (!r && Date.now() < GMGN.directBan) { GMGN.banUntil = Math.min(GMGN.directBan, GMGN.proxy === false || KEYS.gmgn ? Infinity : GMGN.proxyBan || GMGN.directBan); throw new Error('GMGN rate-limited our keys'); }
    if (!r) r = await fetch(GMGN.host + job.path + '?' + qs, job.body ? { method: 'POST', headers: { 'X-APIKEY': GMGN.key, 'content-type': 'application/json' }, body: JSON.stringify(job.body) } : { headers: { 'X-APIKEY': GMGN.key } });
    const rem = r.headers.get('X-RateLimit-Remaining');
    if (rem !== null && isFinite(+rem)) { const now = Date.now(); GMGN.tokens = Math.min(GMGN.tokens + (now - GMGN.at) / 1000 * GMGN.rate, +rem); GMGN.at = now; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) {
      const wait = (+r.headers.get('Retry-After') || 0) * 1000 || Math.max(0, (+j.reset_at || +r.headers.get('X-RateLimit-Reset') || 0) * 1000 - Date.now());
      if (j.error === 'RATE_LIMIT_BANNED' || wait > 8000 || tries >= 2) {
        // direct key limited: switch to the backup-key proxy if we can, otherwise stop and let the page use backups
        GMGN.directBan = Date.now() + Math.max(wait, 30000);
        try { localStorage.setItem('soi.gmban', GMGN.directBan); } catch (e) {}
        if (!job.body && gmProxyUsable() && PROXY_ANY.has(job.path) && tries < 3) return gmRun(job, w, tries + 1);
        GMGN.banUntil = GMGN.directBan;
        GMGN.q.splice(0).forEach(q => q.rej(new Error('GMGN rate-limited our key')));
        throw new Error('GMGN rate-limited our key');
      }
      GMGN.tokens = -2; GMGN.at = Date.now();                // drain the bucket and requeue at the front
      await sleep(Math.max(1200, wait));
      return gmRun(job, w, tries + 1);
    }
    if (!r.ok || (j.code !== 0 && j.code !== '0')) throw new Error(j.message || j.error || 'GMGN ' + r.status);
    GMGN.ok = true;
    let d = j.data;
    if (d && d.data !== undefined && d.code !== undefined) d = d.data;      // /market/rank is double wrapped
    job.res(d);
  } catch (e) { if (GMGN.ok === null) GMGN.ok = false; job.rej(e); }
}

/* ---------- DexScreener ---------- */
const dsTokenPairs = ca => J(`${DS}/latest/dex/tokens/${ca}`).then(r => r.pairs || []);
async function dsTokens(chain, addrs) {
  const out = [];
  for (let i = 0; i < addrs.length; i += 30) {
    const ps = await J(`${DS}/tokens/v1/${chain}/${addrs.slice(i, i + 30).join(',')}`).catch(() => []);
    out.push(...(ps || []));
  }
  const best = {};
  for (const p of out) {
    const k = (p.baseToken?.address || '').toLowerCase();
    if (!best[k] || (p.liquidity?.usd || 0) > (best[k].liquidity?.usd || 0)) best[k] = p;
  }
  return best;
}

/* ---------- GoPlus (backup when GMGN has no security data) ---------- */
async function goplus(chain, ca) {
  if (chain === 'solana') { const r = await J(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${ca}`); return r.result?.[ca] || Object.values(r.result || {})[0] || null; }
  if (GP_CHAIN[chain]) { const r = await J(`https://api.gopluslabs.io/api/v1/token_security/${GP_CHAIN[chain]}?contract_addresses=${ca}`); return r.result?.[ca.toLowerCase()] || Object.values(r.result || {})[0] || null; }
  return null;
}

/* ---------- RugCheck (Solana, free, no key): second backup ---------- */
const rugcheck = ca => J(`https://api.rugcheck.xyz/v1/tokens/${ca}/report`, {}, 20000);

/* ---------- Telegram (sent from the browser; no-cors so the response is unreadable) ---------- */
function tgSend(text) {
  const t = ld('soi.alerts', {});
  if (!t.tgToken || !t.tgChat) return false;
  fetch(`https://api.telegram.org/bot${encodeURIComponent(t.tgToken)}/sendMessage`, {
    method: 'POST', mode: 'no-cors',
    body: new URLSearchParams({ chat_id: t.tgChat, text, disable_web_page_preview: 'true' }),
  }).catch(() => {});
  return true;
}
