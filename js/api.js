/* soi. api — mọi lời gọi mạng nằm ở đây */
const CH = { solana: 'Solana', bsc: 'BSC', robinhood: 'Robinhood' };
const GC = { solana: 'sol', bsc: 'bsc', robinhood: 'robinhood' };          // tên chuỗi của GMGN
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

/* ---------- GMGN OpenAPI (gọi thẳng từ trình duyệt, GMGN cho phép CORS) ---------- */
const GMGN = {
  key: KEYS.gmgn || 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d',
  host: 'https://openapi.gmgn.ai',
  // trọng số rate limit theo tài liệu GMGN; gói Free: 5 điểm/giây, tối đa 5
  W: { '/v1/token/info': 1, '/v1/token/security': 1, '/v1/market/token_top_holders': 5, '/v1/market/rank': 4, '/v1/user/kol': 1, '/v1/user/smartmoney': 1, '/v1/user/wallet_stats': 5, '/v1/user/created_tokens': 2, '/v1/user/wallet_activity': 3, '/v1/user/wallet_token_balance': 1, '/v1/callout/global': 3, '/v1/callout/get_record': 3, '/v1/market/token_top_traders': 5 },
  rate: 1.5, cap: 5.4, tokens: 0, at: Date.now(),     // chậm hơn mức 5/giây và đồng bộ theo X-RateLimit-Remaining để không bị phạt 30 giây
  q: [], busy: false, ok: null, banUntil: 0,
};
const gmBanned = () => Date.now() < GMGN.banUntil;
/* Trên Vercel: các lệnh nền (bảng hot, luồng KOL, smart money, chấm KOL) đi qua /api/gmgn có cache CDN,
 * nên nhiều người mở web cùng lúc vẫn chỉ tốn một lượt gọi GMGN. Soi CA vẫn gọi thẳng cho nhanh. */
const PROXY_OK = new Set(['/v1/market/rank', '/v1/user/kol', '/v1/user/smartmoney', '/v1/user/wallet_stats', '/v1/user/created_tokens', '/v1/user/wallet_activity']);
GMGN.proxy = /^https?:$/.test(location.protocol) && !/^(localhost|127\.|soi\.test)/.test(location.hostname) ? null : false;   // null = chưa thử
const proxyUrl = (path, qs) => { const q = new URLSearchParams(qs); q.delete('timestamp'); q.delete('client_id'); q.set('p', path.replace('/v1/', '')); return '/api/gmgn?' + q; };
/* prio: 0 = soi CA (ưu tiên), 1 = nền (bảng, luồng KOL) */
function gm(path, params = {}, prio = 0, body = null) {
  if (gmBanned()) return Promise.reject(new Error('GMGN tạm khoá key tới ' + new Date(GMGN.banUntil).toLocaleTimeString('vi-VN')));
  return new Promise((res, rej) => {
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
      if (gmBanned()) { job.rej(new Error('GMGN tạm khoá key')); continue; }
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
    if (!job.body && job.prio === 1 && GMGN.proxy !== false && PROXY_OK.has(job.path) && !KEYS.gmgn) {
      try {
        r = await fetch(proxyUrl(job.path, qs));
        if (!(r.headers.get('content-type') || '').includes('json')) { GMGN.proxy = false; r = null; } else if (r.status === 400 || r.status >= 500) r = null; else GMGN.proxy = true;
      } catch (e) { GMGN.proxy = false; r = null; }
    }
    if (!r) r = await fetch(GMGN.host + job.path + '?' + qs, job.body ? { method: 'POST', headers: { 'X-APIKEY': GMGN.key, 'content-type': 'application/json' }, body: JSON.stringify(job.body) } : { headers: { 'X-APIKEY': GMGN.key } });
    const rem = r.headers.get('X-RateLimit-Remaining');
    if (rem !== null && isFinite(+rem)) { const now = Date.now(); GMGN.tokens = Math.min(GMGN.tokens + (now - GMGN.at) / 1000 * GMGN.rate, +rem); GMGN.at = now; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) {
      const wait = (+r.headers.get('Retry-After') || 0) * 1000 || Math.max(0, (+j.reset_at || +r.headers.get('X-RateLimit-Reset') || 0) * 1000 - Date.now());
      if (j.error === 'RATE_LIMIT_BANNED' || wait > 8000 || tries >= 2) {
        // bị khoá: ngừng gọi GMGN tới khi hết hạn, trả lỗi ngay cho mọi lệnh đang chờ để trang dùng nguồn dự phòng
        GMGN.banUntil = Date.now() + Math.max(wait, 30000);
        GMGN.q.splice(0).forEach(q => q.rej(new Error('GMGN tạm khoá key')));
        throw new Error('GMGN tạm khoá key');
      }
      GMGN.tokens = -2; GMGN.at = Date.now();                // phạt bucket rồi xếp lại hàng đầu
      await sleep(Math.max(1200, wait));
      return gmRun(job, w, tries + 1);
    }
    if (!r.ok || (j.code !== 0 && j.code !== '0')) throw new Error(j.message || j.error || 'GMGN ' + r.status);
    GMGN.ok = true;
    let d = j.data;
    if (d && d.data !== undefined && d.code !== undefined) d = d.data;      // /market/rank bọc hai lớp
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

/* ---------- GoPlus (dự phòng khi GMGN không trả bảo mật) ---------- */
async function goplus(chain, ca) {
  if (chain === 'solana') { const r = await J(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${ca}`); return r.result?.[ca] || Object.values(r.result || {})[0] || null; }
  if (GP_CHAIN[chain]) { const r = await J(`https://api.gopluslabs.io/api/v1/token_security/${GP_CHAIN[chain]}?contract_addresses=${ca}`); return r.result?.[ca.toLowerCase()] || Object.values(r.result || {})[0] || null; }
  return null;
}

/* ---------- RugCheck (Solana, miễn phí, không cần key): nguồn dự phòng thứ hai ---------- */
const rugcheck = ca => J(`https://api.rugcheck.xyz/v1/tokens/${ca}/report`, {}, 20000);

/* ---------- Telegram (gửi thẳng từ trình duyệt; no-cors nên không đọc được phản hồi) ---------- */
function tgSend(text) {
  const t = ld('soi.alerts', {});
  if (!t.tgToken || !t.tgChat) return false;
  fetch(`https://api.telegram.org/bot${encodeURIComponent(t.tgToken)}/sendMessage`, {
    method: 'POST', mode: 'no-cors',
    body: new URLSearchParams({ chat_id: t.tgChat, text, disable_web_page_preview: 'true' }),
  }).catch(() => {});
  return true;
}
