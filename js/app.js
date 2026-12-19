/* Degen Eye app — shared state, hot board, KOL feed, watchlist, alerts, KOL list, boot */
const S = {
  kols: ld('soi.kols', []), hits: ld('soi.hits', {}), recent: ld('soi.recent', []),
  chain: 'all', tf: 'h24', sort: 'vol', hot: [], prev: {}, metas: null, metaCache: {}, feedKols: {}, src: 'dex',
};

/* ===================== hero ===================== */
{
  const svg = $('#heroArt'); const cols = ['#ff3d8b', '#ffd60a', '#f1f0ff', '#151b6e', '#7d8bff'];
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // the big eye sits in the middle (ellipse 170×95), bubbles = holders orbit around it
  const out = (x, y, rad) => ((x - 260) / (170 + rad)) ** 2 + ((y - 210) / (95 + rad)) ** 2 > 1;
  const B = [];
  for (let i = 0; i < 40; i++) { const rad = 7 + r() ** 2 * 34; for (let k = 0; k < 500; k++) { const a = r() * 6.283, d = 120 + r() * 140; const x = 260 + Math.cos(a) * d * 1.2, y = 210 + Math.sin(a) * d * .85; if (x - rad < 4 || x + rad > 516 || y - rad < 4 || y + rad > 416 || !out(x, y, rad + 6)) continue; if (B.every(b => Math.hypot(b.x - x, b.y - y) > b.r + rad + 5)) { B.push({ x, y, r: rad, c: (r() * 5) | 0 }); break; } } }
  const L = B.filter(() => r() < .45).map(b => `<line x1="${b.x}" y1="${b.y}" x2="260" y2="210" stroke="#fff" stroke-opacity=".28" stroke-width="1.5" stroke-dasharray="3 5"/>`);
  const C = 'fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"';
  const eye = `<g class="par" data-d="10"><g class="pb eye">
    <path ${C} d="M62 112V86a18 18 0 0 1 18-18h26M414 68h26a18 18 0 0 1 18 18v26M458 308v26a18 18 0 0 1-18 18h-26M106 352H80a18 18 0 0 1-18-18v-26"/>
    <g class="lid"><path d="M96 216Q260 76 424 216Q260 356 96 216Z" fill="#04050c" opacity=".55"/>
    <path d="M90 210Q260 70 430 210Q260 350 90 210Z" fill="#f1f0ff" stroke="#04050c" stroke-width="5" stroke-linejoin="round"/>
    <clipPath id="eyeClip"><path d="M90 210Q260 70 430 210Q260 350 90 210Z"/></clipPath>
    <g clip-path="url(#eyeClip)"><g id="pupil"><circle cx="260" cy="210" r="66" fill="#ff3d8b" stroke="#04050c" stroke-width="5"/><circle cx="260" cy="210" r="46" fill="none" stroke="#04050c" stroke-opacity=".25" stroke-width="3" stroke-dasharray="4 7"/><circle cx="260" cy="210" r="27" fill="#04050c"/><circle cx="282" cy="186" r="15" fill="#ffd60a"/><circle cx="244" cy="230" r="5" fill="#fff" opacity=".8"/></g>
    <rect class="scan" x="90" y="80" width="340" height="4" fill="#ffd60a" opacity=".85"/></g></g>
    <g font-family="Unbounded,sans-serif" font-weight="800"><rect x="300" y="300" width="150" height="40" rx="20" fill="#ffd60a" stroke="#04050c" stroke-width="3"/><text x="375" y="326" text-anchor="middle" font-size="15" fill="#0f1130">DEV 31.4%</text></g>
  </g></g>`;
  svg.innerHTML = `<g class="par" data-d="6">${L.join('')}</g>` + B.map((b, i) => `<g class="par" data-d="${(4 + b.r / 4).toFixed(1)}"><g class="pb" style="animation-delay:${(.3 + i * .03).toFixed(2)}s"><g class="float"><circle cx="${b.x + 3}" cy="${b.y + 4}" r="${b.r}" fill="#04050c" opacity=".5"/><circle cx="${b.x}" cy="${b.y}" r="${b.r}" fill="${cols[b.c]}" stroke="#04050c" stroke-width="2.5"/><circle cx="${b.x - b.r * .35}" cy="${b.y - b.r * .38}" r="${b.r * .22}" fill="#fff" opacity="${b.c === 2 ? 0 : .3}"/></g></g></g>`).join('') + eye;
  const h = $('#h1'); let k = 0;
  h.innerHTML = h.innerHTML.split('<br>').map(l => l.split(' ').map(w => `<span class="w" style="animation-delay:${(k++ * .09).toFixed(2)}s">${w}</span>`).join(' ')).join('<br>');
  if (!still) {
    const hero = $('.hero'); let raf = 0;
    hero.addEventListener('pointermove', e => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const rc = hero.getBoundingClientRect(); const x = (e.clientX - rc.left) / rc.width - .5, y = (e.clientY - rc.top) / rc.height - .5; $$('#heroArt .par').forEach(g => { const d = +g.dataset.d; g.style.transform = `translate(${(-x * d * 2).toFixed(1)}px,${(-y * d * 2).toFixed(1)}px)`; }); lookAt(e.clientX, e.clientY); }); });
    hero.addEventListener('pointerleave', () => { $$('#heroArt .par').forEach(g => g.style.transform = ''); $('#pupil').style.transform = ''; });
    function lookAt(cx, cy) { const rc = svg.getBoundingClientRect(), k = rc.width / 520, ex = rc.left + 260 * k, ey = rc.top + 210 * k, dx = cx - ex, dy = cy - ey, d = Math.hypot(dx, dy) || 1, m = Math.min(1, d / (260 * k)); $('#pupil').style.transform = `translate(${(dx / d * m * 48).toFixed(1)}px,${(dy / d * m * 30).toFixed(1)}px)`; }
  }
}

/* ===================== hot board ===================== */
const gmRow = (x, chain, tf) => ({
  chainId: chain, url: `https://gmgn.ai/${GC[chain]}/token/${x.address}`,
  baseToken: { address: x.address, symbol: x.symbol, name: x.name }, info: { imageUrl: x.logo }, priceUsd: x.price,
  priceChange: { [tf]: +x.price_change_percent, m5: +x.price_change_percent5m, h1: +x.price_change_percent1h },
  volume: { [tf]: +x.volume }, txns: { [tf]: { buys: +x.buys || 0, sells: +x.sells || 0 } },
  liquidity: { usd: +x.liquidity }, marketCap: +x.market_cap, pairCreatedAt: (+x.open_timestamp || +x.creation_timestamp) * 1000,
  _kol: +x.renowned_count || 0, _sm: +x.smart_degen_count || 0, _holders: +x.holder_count || 0,
  _flags: [
    +x.rug_ratio >= .3 && ['b', 'Rug ' + Math.round(x.rug_ratio * 100) + '%'],
    x.is_wash_trading && ['b', 'Wash'],
    +x.is_honeypot === 1 && ['b', 'Honeypot'],
    +x.top_10_holder_rate > .35 && ['w', 'Top10 ' + Math.round(x.top_10_holder_rate * 100) + '%'],
    +x.bundler_rate > .2 && ['w', 'Bundle ' + Math.round(x.bundler_rate * 100) + '%'],
    x.creator_close && ['n', 'Dev sold'],
    +x.cto_flag && ['g', 'CTO'],
  ].filter(Boolean),
});
/* GMGN board: each refresh calls only 1 chain (the stalest), others use the cache, to stay under GMGN IP limits */
const RANK = {};
async function rankOne(c, iv) {
  const d = await gm('/v1/market/rank', { chain: GC[c], interval: iv, limit: 50 }, 1);
  RANK[c + iv] = { t: Date.now(), rows: (d?.rank || []).map(x => gmRow(x, c, S.tf)) };
}
async function loadHotGM() {
  const iv = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' }[S.tf];
  const chains = S.chain === 'all' ? ['solana', 'bsc', 'robinhood'] : [S.chain];
  const stale = chains.slice().sort((a, b) => (RANK[a + iv]?.t || 0) - (RANK[b + iv]?.t || 0));
  let bad = 0;
  try { await rankOne(stale[0], iv); } catch (e) { bad++; }
  const missing = chains.filter(c => !RANK[c + iv]);
  missing.forEach((c, i) => setTimeout(() => rankOne(c, iv).then(() => { if (S.src === 'gm') { mergeRank(); renderHot(); renderTick(); } }, () => {}), 4000 * (i + 1)));
  const rows = chains.flatMap(c => RANK[c + iv]?.rows || []);
  if (!rows.length) throw new Error('GMGN returned nothing');
  return { rows, ok: chains.length - bad - missing.length, total: chains.length };
}
function mergeRank() {
  const iv = { m5: '5m', h1: '1h', h6: '6h', h24: '24h' }[S.tf];
  const chains = S.chain === 'all' ? ['solana', 'bsc', 'robinhood'] : [S.chain];
  const rows = chains.flatMap(c => RANK[c + iv]?.rows || []); if (rows.length) S.hot = rows;
}
async function collect() {
  const want = { solana: new Set(), bsc: new Set(), robinhood: new Set() }, boost = {};
  const add = (c, a) => { if (want[c] && a) want[c].add(c === 'solana' ? a : a.toLowerCase()); };
  const jobs = [
    J(DS + '/token-boosts/top/v1').then(a => a.forEach(x => { add(x.chainId, x.tokenAddress); boost[x.tokenAddress?.toLowerCase()] = x.totalAmount; })),
    J(DS + '/token-boosts/latest/v1').then(a => a.forEach(x => add(x.chainId, x.tokenAddress))),
    J(DS + '/token-profiles/latest/v1').then(a => a.forEach(x => add(x.chainId, x.tokenAddress))),
    ...Object.keys(GT_NET).map(c => J(`https://api.geckoterminal.com/api/v2/networks/${GT_NET[c]}/trending_pools?page=1`).then(r => (r.data || []).forEach(p => { const id = p.relationships?.base_token?.data?.id || ''; add(c, id.slice(id.indexOf('_') + 1)); }))),
  ];
  const res = await Promise.allSettled(jobs);
  const rows = [];
  await Promise.allSettled(Object.keys(want).map(async c => {
    const best = await dsTokens(c, [...want[c]].slice(0, 120));
    for (const k in best) { const p = best[k]; if (SKIP_SYM.has((p.baseToken.symbol || '').toUpperCase())) continue; p._boost = boost[k] || 0; rows.push(p); }
  }));
  return { rows, ok: res.filter(r => r.status === 'fulfilled').length, total: jobs.length };
}
async function loadHot() {
  try {
    let out;
    try { out = await loadHotGM(); S.src = 'gm'; } catch (e) { out = await collect(); S.src = 'dex'; }
    const { rows, ok, total } = out;
    document.body.classList.toggle('gm', S.src === 'gm');
    $('#srcNote').textContent = S.src === 'gm'
      ? 'Source: GMGN trending board, with KOL and smart money wallet counts plus risk flags (rug, wash trading, top 10, bundles). Refreshes every 30s. Tap a row to x-ray it, tap ☆ to watch it.'
      : 'Source: trending tokens on GeckoTerminal and boosted tokens on DexScreener. GMGN isn’t answering (key probably rate-limited for a bit), so we’re on the backup feed.';
    if (rows.length) { S.prev = {}; S.hot.forEach(p => S.prev[p.baseToken.address] = p.priceUsd); S.hot = rows; }
    $('#liveTxt').textContent = `${S.hot.length} tokens · updated ${new Date().toLocaleTimeString('en-US')}${ok < total && S.src !== 'gm' ? ` · ${total - ok}/${total} sources down` : ''}`;
    renderHot(); renderTick();
  } catch (e) { $('#liveTxt').textContent = 'Couldn’t load data: ' + e.message; }
}
function renderHot() {
  const tf = S.tf, lab = { m5: '5p', h1: '1h', h6: '6h', h24: '24h' }[tf];
  $('#thChg').textContent = lab; $('#thVol').textContent = 'Vol ' + lab;
  let rows = S.hot.filter(p => S.chain === 'all' || p.chainId === S.chain);
  const tx = p => (p.txns?.[tf]?.buys || 0) + (p.txns?.[tf]?.sells || 0);
  const f = { vol: p => p.volume?.[tf] || 0, chg: p => p.priceChange?.[tf] ?? -1e9, txn: tx, mc: p => p.marketCap || p.fdv || 0, new: p => p.pairCreatedAt || 0, kol: p => (p._kol || 0) * 1e3 + (p._sm || 0) }[S.sort];
  rows.sort((a, b) => f(b) - f(a)); rows = rows.slice(0, 60);
  const body = $('#hotBody');
  if (!rows.length) { body.innerHTML = `<tr><td colspan="12" class="mute" style="padding:28px 10px">${S.hot.length ? 'Nothing on this chain yet.' : '<span class="load">Gathering data</span>'}</td></tr>`; return; }
  body.innerHTML = rows.map((p, i) => {
    const b = p.baseToken, img = p.info?.imageUrl, t = p.txns?.[tf] || {}, pv = S.prev[b.address];
    const fl = pv && pv !== p.priceUsd ? (+p.priceUsd > +pv ? ' class="fu"' : ' class="fd"') : '';
    const w = WL.has(b.address);
    return `<tr data-ca="${esc(b.address)}"${fl}><td class="rank"><button type="button" class="star${w ? ' on' : ''}" data-star="${esc(b.address)}" aria-label="${w ? 'Unwatch' : 'Watch'} ${esc(b.symbol)}">${w ? '★' : '☆'}</button>${i + 1}</td>
      <td><div class="tk">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="ph2">${initials(b.symbol)}</span>`}<div><b>${esc(b.symbol)}</b> ${radarChip(p)}<small>${esc(b.name)}</small></div>${p._boost ? `<span class="tag hot" title="DexScreener boost">⚡${esc(p._boost)}</span>` : ''}</div>
        ${p._flags?.length ? `<div class="flags">${p._flags.map(x => `<span class="fl-${x[0]}">${esc(x[1])}</span>`).join('')}</div>` : ''}</td>
      <td><span class="ch ${esc(p.chainId)}">${esc(CH[p.chainId] || p.chainId)}</span></td>
      <td class="r">${price(p.priceUsd)}</td><td class="r">${pct(p.priceChange?.[tf])}</td><td class="r">${usd(p.volume?.[tf])}</td>
      <td class="r hide-s"><span class="up">${num(t.buys || 0, 0)}</span> / <span class="dn">${num(t.sells || 0, 0)}</span></td>
      <td class="r">${usd(p.marketCap || p.fdv)}</td><td class="r hide-s">${usd(p.liquidity?.usd)}</td><td class="r hide-s">${age(p.pairCreatedAt)}</td>
      <td class="r gmc">${p._kol ? `<b style="color:var(--pink)">${esc(p._kol)}</b>` : '<span class="mute">0</span>'}</td><td class="r gmc hide-s">${p._sm ? esc(p._sm) : '<span class="mute">0</span>'}</td></tr>`;
  }).join('');
}
function renderTick() {
  const t = S.hot.slice().sort((a, b) => (b.volume?.[S.tf] || 0) - (a.volume?.[S.tf] || 0)).slice(0, 24); if (!t.length) return;
  const one = t.map(p => `<button type="button" data-ca="${esc(p.baseToken.address)}"><span>${esc(p.baseToken.symbol)}</span><span>${price(p.priceUsd)}</span>${pct(p.priceChange?.h1 ?? p.priceChange?.[S.tf])}</button>`).join('');
  $('#tick').innerHTML = one + one; $('#tick').style.animationDuration = Math.max(30, t.length * 4) + 's';
}
async function loadMetas() {
  try {
    const m = await J(DS + '/metas/trending/v1'); S.metas = (m || []).slice(0, 14);
    $('#metas').innerHTML = S.metas.map(x => { const ch = typeof x.marketCapChange === 'object' ? (x.marketCapChange?.h24 ?? x.marketCapChange?.h6) : x.marketCapChange; return `<button type="button" class="meta" data-slug="${esc(x.slug)}"><b>${esc(x.name)}</b><small>${esc(x.tokenCount ?? '')} token · ${usd(x.marketCap)} ${ch != null ? pct(ch) : ''}</small></button>`; }).join('');
  } catch (e) { S.metas = S.metas || []; $('#metas').innerHTML = ''; }
}
function setSeg(id, v) { $$(id + ' button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); }

/* ===================== KOL feed ===================== */
const FEED = { seen: new Set(), first: true, list: [] };
async function loadFeed() {
  const all = [];
  for (const c of ['solana', 'bsc']) { try { const d = await gm('/v1/user/kol', { chain: GC[c], limit: 50 }, 1); (d?.list || []).forEach(x => { x._c = c; all.push(x); }); } catch (e) {} }
  if (!all.length) { $('#feedTxt').textContent = 'No data yet'; return; }
  $('#feedBox').hidden = false;
  all.sort((a, b) => b.timestamp - a.timestamp); FEED.list = all;
  all.forEach(x => { if (x.maker && x.maker_info?.twitter_username) S.feedKols[x.maker] = '@' + x.maker_info.twitter_username; });
  $('#feedTxt').textContent = `${all.length} latest trades · ${new Date().toLocaleTimeString('en-US')}`;
  const cnt = {};
  all.filter(x => x.side === 'buy' && Date.now() / 1000 - x.timestamp < 3600).forEach(x => { const k = x.base_address; cnt[k] = cnt[k] || { sym: x.base_token?.symbol, set: new Set(), usd: 0 }; cnt[k].set.add(x.maker); cnt[k].usd += +x.amount_usd || 0; });
  $('#hotk').innerHTML = Object.entries(cnt).filter(([, v]) => v.set.size > 1).sort((a, b) => b[1].set.size - a[1].set.size).slice(0, 8).map(([a, v]) => `<button type="button" data-ca="${esc(a)}">${esc(v.sym)} · ${v.set.size} KOL · ${usd(v.usd)}</button>`).join('') || '<span class="mute small">No token got bought by 2+ KOLs in the last hour.</span>';
  $('#feed').innerHTML = all.slice(0, 60).map(x => {
    const n = x.maker_info?.twitter_username ? '@' + x.maker_info.twitter_username : (x.maker_info?.name || short(x.maker));
    const av = x.maker_info?.avatar;
    return `<div class="fi" data-ca="${esc(x.base_address)}"><span class="sd ${x.side === 'buy' ? 'b' : 's'}">${x.side === 'buy' ? 'BUY' : 'SELL'}</span><div class="who">${av ? `<img src="${esc(av)}" alt="" loading="lazy">` : ''}<div><b>${esc(n)}</b> <small>${x.side === 'buy' ? 'aped' : 'dumped'} <b>${esc(x.base_token?.symbol || short(x.base_address))}</b> · ${esc(CH[x._c])}</small></div></div><div style="text-align:right"><b>${usd(x.amount_usd)}</b><br><small>${age(x.timestamp * 1000)} ago</small></div></div>`;
  }).join('');
  runAlerts(all);
}

/* ===================== watchlist ===================== */
const WL = {
  list: ld('soi.wl', []),
  has(ca) { return this.list.some(x => same(x.ca, ca)); },
  save() { sv('soi.wl', this.list); renderWL(); },
  add(o) { if (!this.has(o.ca) && !PLAN.isPro() && this.list.length >= FREE_WL) return openUpgrade(`Free plan watches up to ${FREE_WL} tokens. Premium is unlimited.`); if (!this.has(o.ca)) { this.list.unshift(o); this.save(); toast('Added to watchlist 👀'); setTimeout(refreshWL, 50); } },
  remove(ca) { this.list = this.list.filter(x => !same(x.ca, ca)); this.save(); toast('Unwatched'); },
  toggle(R) {
    if (this.has(R.ca)) return this.remove(R.ca);
    const m = tokenMeta(R); this.add({ ca: R.ca, chain: R.chain, sym: m.sym, img: m.img, p0: +R.P?.priceUsd || +R.gi?.price?.price || 0, t: Date.now(), score: R.V?.score, level: R.V?.level });
  },
  toggleRow(p) {
    const ca = p.baseToken.address;
    if (this.has(ca)) return this.remove(ca);
    this.add({ ca, chain: p.chainId, sym: p.baseToken.symbol, img: p.info?.imageUrl || '', p0: +p.priceUsd || 0, t: Date.now() });
  },
  live: {},
};
async function refreshWL() {
  if (!WL.list.length) return;
  const by = {}; WL.list.forEach(x => (by[x.chain] = by[x.chain] || []).push(x.ca));
  await Promise.allSettled(Object.entries(by).map(async ([c, a]) => { const best = await dsTokens(c, a); for (const k in best) WL.live[k] = best[k]; }));
  renderWL();
}
function renderWL() {
  const box = $('#wlBody'); $('#wlCount').textContent = WL.list.length || '';
  if (!WL.list.length) { box.innerHTML = '<div class="empty">Not watching anything yet. Tap ☆ on the hot board or Watch in a report.</div>'; return; }
  box.innerHTML = WL.list.map(x => {
    const p = WL.live[x.ca.toLowerCase()], now = +p?.priceUsd, ch = x.p0 && now ? (now / x.p0 - 1) * 100 : NaN;
    return `<div class="wli" data-ca="${esc(x.ca)}">${x.img ? `<img src="${esc(x.img)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.sym)}</span>`}
      <div><b>${esc(x.sym)}</b> ${p ? radarChip(p) : ''} <span class="ch ${esc(x.chain)}">${esc(CH[x.chain] || x.chain)}</span>${x.level ? ` <span class="lv lv-${esc(x.level)}">${esc(x.score ?? '')}</span>` : ''}<small>watched ${age(x.t)} ago · price then ${price(x.p0)}</small></div>
      <div class="r"><b>${price(now)}</b><small>${pct(ch)} since watched</small></div>
      <div class="r hide-s"><b>${usd(p?.marketCap || p?.fdv)}</b><small>24h ${pct(p?.priceChange?.h24)}</small></div>
      <div class="wla"><a class="btn" href="https://gmgn.ai/${GC[x.chain]}/token/${esc(x.ca)}" target="_blank" rel="noopener">Buy</a><button type="button" class="btn" data-unwl="${esc(x.ca)}" aria-label="Unwatch ${esc(x.sym)}">✕</button></div></div>`;
  }).join('');
}

/* ===================== alerts ===================== */
const AL = { cfg: ld('soi.alerts', { tgToken: '', tgChat: '', notify: false, wl: true, multi: true, mine: true, minUsd: 100 }), sent: ld('soi.alertSent', {}) };
function fire(key, title, text, ca) {
  if (AL.sent[key]) return; AL.sent[key] = Date.now();
  const cut = Date.now() - 864e5; for (const k in AL.sent) if (AL.sent[k] < cut) delete AL.sent[k];
  sv('soi.alertSent', AL.sent);
  const link = `${location.href.split('#')[0]}#${ca}`;
  const it = { title, text, ca, t: Date.now() }; AL.log = [it, ...(AL.log || [])].slice(0, 30); renderAlertLog();
  if (AL.cfg.notify && 'Notification' in window && Notification.permission === 'granted') { try { const n = new Notification(title, { body: text, tag: key }); n.onclick = () => { focus(); check(ca); }; } catch (e) {} }
  if (PLAN.isPro()) tgSend(`🔔 ${title}\n${text}\n${link}\nGMGN: https://gmgn.ai/sol/token/${ca}`);
  toast(title);
}
function runAlerts(list) {
  const c = AL.cfg, fresh = list.filter(x => x.side === 'buy' && Date.now() / 1000 - x.timestamp < 900 && (+x.amount_usd || 0) >= (+c.minUsd || 0));
  if (FEED.first) { FEED.first = false; list.forEach(x => FEED.seen.add(x.transaction_hash)); return; }  // don’t re-alert old trades on page open
  const name = x => x.maker_info?.twitter_username ? '@' + x.maker_info.twitter_username : short(x.maker);
  for (const x of fresh) {
    if (FEED.seen.has(x.transaction_hash)) continue; FEED.seen.add(x.transaction_hash);
    const sym = x.base_token?.symbol || short(x.base_address);
    if (c.wl && WL.has(x.base_address)) fire('wl:' + x.transaction_hash, `KOL bought ${sym} from your watchlist`, `${name(x)} just aped ${usd(x.amount_usd)} of ${sym}`, x.base_address);
    if (c.top !== false && PLAN.isPro() && TOP.rank?.includes(x.maker)) fire('top:' + x.transaction_hash, `Top ${TOP.rank.indexOf(x.maker) + 1} KOL just bought ${sym}`, `${name(x)} aped ${usd(x.amount_usd)} · ${CH[x._c]}`, x.base_address);
    if (c.mine && S.kols.some(k => same(k.addr, x.maker))) fire('mine:' + x.transaction_hash, `${S.kols.find(k => same(k.addr, x.maker)).name} just bought ${sym}`, `${usd(x.amount_usd)} · ${CH[x._c]}`, x.base_address);
  }
  if (c.multi) {
    const g = {};
    fresh.forEach(x => { (g[x.base_address] = g[x.base_address] || { sym: x.base_token?.symbol, set: new Set() }).set.add(name(x)); });
    for (const [ca, v] of Object.entries(g)) if (v.set.size >= 3) fire('multi:' + ca + ':' + Math.floor(Date.now() / 9e5), `${v.set.size} KOLs aped ${v.sym} within 15 min`, [...v.set].slice(0, 6).join(', '), ca);
  }
}
function renderAlertLog() {
  const b = $('#alLog'); if (!b) return;
  b.innerHTML = (AL.log || []).map(a => `<div class="fi" data-ca="${esc(a.ca)}"><span class="sd b">🔔</span><div><b>${esc(a.title)}</b><br><small>${esc(a.text)}</small></div><small>${age(a.t)} ago</small></div>`).join('') || '<p class="mute small">No alerts yet this session.</p>';
}

/* ===================== KOL list ===================== */
function renderKols() {
  const body = $('#kolBody');
  if (!S.kols.length) { body.innerHTML = `<tr><td colspan="5" style="padding:16px 0"><div class="empty">No wallets yet. Add KOL wallets you trust, or hit “Pull KOLs from GMGN” to load the active ones.</div></td></tr>`; return; }
  const rows = S.kols.map((k, i) => ({ k, i, h: S.hits[k.addr] || [] })).sort((a, b) => b.h.length - a.h.length);
  body.innerHTML = rows.map(({ k, i, h }) => `<tr><td><b>${esc(k.name)}</b>${k.x ? `<br><a href="https://x.com/${esc(k.x.replace(/^@/, ''))}" target="_blank" rel="noopener" style="font-size:13px">${esc('@' + k.x.replace(/^@/, ''))}</a>` : ''}</td><td>${k.chain === 'solana' ? '<span class="ch solana">Solana</span>' : '<span class="ch bsc">EVM</span>'}</td><td><button type="button" class="btn" data-copy="${esc(k.addr)}" style="font-size:13px">${esc(short(k.addr))}</button></td><td class="r">${h.length ? h.slice(0, 4).map(x => `<button type="button" class="tag hot" data-ca="${esc(x.ca)}" style="border:0;cursor:pointer">${esc(x.sym)}</button>`).join(' ') : '<span class="mute">–</span>'}</td><td class="r"><button type="button" class="btn" data-del="${i}" aria-label="Remove ${esc(k.name)}">Remove</button></td></tr>`).join('');
}
const addK = (name, addr, x) => { addr = (addr || '').trim(); const chain = isEvm(addr) ? 'evm' : isSol(addr) ? 'solana' : null; if (!chain || !name) return false; if (S.kols.some(k => same(k.addr, addr))) return false; S.kols.push({ name: String(name).trim(), addr, chain, x: (x || '').trim() }); return true; };

/* ===================== recent ===================== */
function addRecent(R) {
  const sym = tokenMeta(R).sym;
  S.recent = [{ ca: R.ca, sym }, ...S.recent.filter(r => r.ca !== R.ca)].slice(0, 8); sv('soi.recent', S.recent); renderRecent();
}
function addRecentW(a) { S.recent = [{ ca: a, sym: '👛 ' + short(a) }, ...S.recent.filter(r => r.ca !== a)].slice(0, 8); sv('soi.recent', S.recent); renderRecent(); }
function renderRecent() { $('#recent').innerHTML = S.recent.map(r => `<button type="button" class="chip" data-ca="${esc(r.ca)}">${esc(r.sym || short(r.ca))}</button>`).join(''); }

/* ===================== events ===================== */
const onCa = sel => $(sel).addEventListener('click', e => { if (e.target.closest('a,[data-copy],[data-star],[data-unwl],[data-del]')) return; const d = e.target.closest('[data-ca]'); if (d) check(d.dataset.ca); });
['#feed', '#hotk', '#tick', '#recent', '#wlBody', '#alLog'].forEach(onCa);
$('#hotBody').addEventListener('click', e => {
  const s = e.target.closest('[data-star]');
  if (s) { const p = S.hot.find(x => x.baseToken.address === s.dataset.star); if (p) { WL.toggleRow(p); renderHot(); refreshWL(); } return; }
  const tr = e.target.closest('tr[data-ca]'); if (tr) check(tr.dataset.ca);
});
$('#wlBody').addEventListener('click', e => { const u = e.target.closest('[data-unwl]'); if (u) { WL.remove(u.dataset.unwl); renderHot(); } });
$('#repIn').addEventListener('click', e => {
  const c = e.target.closest('[data-copy]'); if (c) return copy(c.dataset.copy);
  if (e.target.closest('a')) return;
  const a = e.target.closest('button[data-ca],tr[data-ca]'); if (a) check(a.dataset.ca);
});
$('#metas').addEventListener('click', async e => {
  const b = e.target.closest('.meta'); if (!b) return;
  try {
    const m = await J(`${DS}/metas/meta/v1/${encodeURIComponent(b.dataset.slug)}`);
    const ps = (m.pairs || []).filter(p => !SKIP_SYM.has((p.baseToken?.symbol || '').toUpperCase()));
    if (ps.length) { const seen = new Set(); S.hot = ps.filter(p => !seen.has(p.baseToken.address) && seen.add(p.baseToken.address)); S.chain = 'all'; setSeg('#chainSeg', 'all'); renderHot(); $('#liveTxt').textContent = `Narrative “${m.name || b.dataset.slug}” · ${S.hot.length} tokens · board goes back to trending on the next refresh`; }
  } catch (err) { toast('Couldn’t load that narrative'); }
});
$('#chainSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.chain = b.dataset.v; setSeg('#chainSeg', S.chain); renderHot(); if (S.src === 'gm') loadHot(); });
$('#tfSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.tf = b.dataset.v; setSeg('#tfSeg', S.tf); renderHot(); if (S.src === 'gm') loadHot(); });
$('#sortSel').addEventListener('change', e => { S.sort = e.target.value; renderHot(); });
$('#caForm').addEventListener('submit', e => { e.preventDefault(); check($('#caIn').value); });
$('#caIn').addEventListener('paste', e => { const t = (e.clipboardData?.getData('text') || '').trim(); if (isEvm(t) || isSol(t)) { e.preventDefault(); check(t); } });
window.addEventListener('hashchange', () => { const h = decodeURIComponent(location.hash.slice(1)); if ((isEvm(h) || isSol(h)) && h !== RS.cur?.ca) check(h); });
new ResizeObserver(() => { if (RS.cur?.hs && $('#bub')) drawBub(RS.cur); }).observe($('#report'));

$('#kolBody').addEventListener('click', e => {
  const c = e.target.closest('[data-copy]'); if (c) return copy(c.dataset.copy);
  const a = e.target.closest('[data-ca]'); if (a) return check(a.dataset.ca);
  const d = e.target.closest('[data-del]'); if (d) { S.kols.splice(+d.dataset.del, 1); sv('soi.kols', S.kols); renderKols(); toast('Removed'); }
});
$('#addKol').onclick = () => { $('#kolForm').reset(); $('#dlgKol').showModal(); };
$('#kAddr').addEventListener('input', e => { const v = e.target.value.trim(); if (isEvm(v)) $('#kChain').value = 'evm'; else if (isSol(v)) $('#kChain').value = 'solana'; });
$('#kolForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; if (!addK($('#kName').value, $('#kAddr').value, $('#kX').value)) { e.preventDefault(); toast('Invalid wallet or already added'); return; } sv('soi.kols', S.kols); renderKols(); toast('Added'); });
$('#bulkKol').onclick = () => { $('#bulkIn').value = ''; $('#dlgBulk').showModal(); };
$('#bulkForm').addEventListener('submit', e => {
  if (e.submitter?.value !== 'ok') return; const t = $('#bulkIn').value.trim(); let n = 0;
  try { const a = JSON.parse(t); if (Array.isArray(a)) a.forEach(k => { if (addK(k.name, k.addr, k.x)) n++; }); }
  catch (err) { t.split(/\n+/).forEach(l => { const p = l.split(/[,\t;|]+/).map(s => s.trim()); if (p.length >= 2 && addK(p[0], p[1], p[2])) n++; }); }
  sv('soi.kols', S.kols); renderKols(); toast(`Imported ${n} wallets`);
});
$('#expKol').onclick = () => copy(JSON.stringify(S.kols));
$('#gmKol').onclick = () => {
  let n = 0; const seen = new Set();
  FEED.list.forEach(x => { const h = x.maker_info?.twitter_username; if (!h || seen.has(x.maker)) return; seen.add(x.maker); if (addK('@' + h, x.maker, '@' + h)) n++; });
  sv('soi.kols', S.kols); renderKols(); toast(n ? `Added ${n} KOL wallets from GMGN` : 'No new wallets, wait for the KOL feed to load');
};

/* settings */
$('#openSet').onclick = () => { $('#sGmgn').value = KEYS.gmgn || ''; $('#dlgSet').showModal(); };
$('#setForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; KEYS.gmgn = $('#sGmgn').value.trim(); sv('soi.keys', KEYS); GMGN.key = KEYS.gmgn || GMGN.key; toast('Saved'); });
$('#openAl').onclick = () => {
  const c = AL.cfg; $('#aTok').value = c.tgToken || ''; $('#aChat').value = c.tgChat || ''; $('#aNotify').checked = !!c.notify; $('#aWl').checked = c.wl !== false; $('#aMulti').checked = c.multi !== false; $('#aMine').checked = c.mine !== false; $('#aSmart').checked = c.smart !== false; $('#aTop').checked = c.top !== false; $('#aMin').value = c.minUsd ?? 100;
  const pro = PLAN.isPro(); ['#aSmart', '#aTop', '#aTok', '#aChat', '#aTest'].forEach(s => $(s).disabled = !pro); if (!pro) { $('#aSmart').checked = $('#aTop').checked = false; } $('#alPro').hidden = pro;
  renderAlertLog(); $('#dlgAl').showModal();
};
$('#aNotify').addEventListener('change', async e => { if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p !== 'granted') { e.target.checked = false; toast('Your browser hasn’t allowed notifications'); } } });
$('#aTest').onclick = () => { if (!PLAN.isPro()) return openUpgrade(); saveAl(); if (!tgSend('✅ Degen Eye is hooked up to Telegram. KOL alerts land here while the page is open. LFG.')) toast('Fill in the bot token and chat id first'); else toast('Test ping sent, check Telegram'); };
function saveAl() { AL.cfg = { tgToken: $('#aTok').value.trim(), tgChat: $('#aChat').value.trim(), notify: $('#aNotify').checked, wl: $('#aWl').checked, multi: $('#aMulti').checked, mine: $('#aMine').checked, smart: $('#aSmart').checked, top: $('#aTop').checked, minUsd: +$('#aMin').value || 0 }; sv('soi.alerts', AL.cfg); }
$('#alForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; saveAl(); toast('Alerts saved'); });

/* ===================== boot ===================== */
renderRecent(); renderKols(); renderHot(); renderWL();
loadMetas(); loadHot(); loadFeed().finally(() => setTimeout(() => loadTop(), 3000)); setTimeout(() => loadSmart(), 1500); refreshWL();
setInterval(() => { if (!document.hidden) loadHot(); }, 30000);
// hidden tab: only poll the KOL feed if alerts are on, and less often to save GMGN calls
const alertsOn = () => !!(AL.cfg.notify || (AL.cfg.tgToken && AL.cfg.tgChat));
let feedTick = 0;
setInterval(() => { feedTick++; if (!document.hidden || (alertsOn() && feedTick % 2 === 0)) loadFeed(); }, 30000);
setInterval(() => { if (!document.hidden || (alertsOn() && AL.cfg.smart !== false)) loadSmart(); }, 45000);
setInterval(() => { if (!document.hidden) loadTop(); }, 6e5);
setInterval(() => { if (!document.hidden) refreshWL(); }, 30000);
setInterval(() => { if (!document.hidden) loadMetas(); }, 120000);
// wait until every script (top.js, callout.js…) has loaded before opening a report from the link
document.addEventListener('DOMContentLoaded', () => { const h0 = decodeURIComponent(location.hash.slice(1)); if (isEvm(h0) || isSol(h0)) check(h0); });
setInterval(() => $$('.cd[data-at]').forEach(e => { e.textContent = Math.max(0, Math.ceil((+e.dataset.at - Date.now()) / 1000)); }), 1000);
