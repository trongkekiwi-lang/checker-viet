/* soi. app — trạng thái chung, bảng hot, luồng KOL, watchlist, cảnh báo, danh sách KOL, khởi động */
const S = {
  kols: ld('soi.kols', []), hits: ld('soi.hits', {}), recent: ld('soi.recent', []),
  chain: 'all', tf: 'h24', sort: 'vol', hot: [], prev: {}, metas: null, metaCache: {}, feedKols: {}, src: 'dex',
};

/* ===================== hero ===================== */
{
  const svg = $('#heroArt'); const cols = ['#ff3d8b', '#ffd60a', '#f1f0ff', '#151b6e', '#7d8bff'];
  let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const B = [{ x: 260, y: 210, r: 92, c: 0 }];
  for (let i = 0; i < 46; i++) { const rad = 10 + r() ** 2 * 58; for (let k = 0; k < 400; k++) { const a = r() * 6.283, d = 40 + r() * 190; const x = 260 + Math.cos(a) * d * 1.15, y = 210 + Math.sin(a) * d * .9; if (x - rad < 4 || x + rad > 516 || y - rad < 4 || y + rad > 416) continue; if (B.every(b => Math.hypot(b.x - x, b.y - y) > b.r + rad + 5)) { B.push({ x, y, r: rad, c: (r() * 5) | 0 }); break; } } }
  const L = []; for (let i = 1; i < B.length; i++) if (r() < .35) { const j = (r() * i) | 0; L.push(`<line x1="${B[i].x}" y1="${B[i].y}" x2="${B[j].x}" y2="${B[j].y}" stroke="#fff" stroke-opacity=".3" stroke-width="1.5" stroke-dasharray="3 5"/>`); }
  svg.innerHTML = `<g class="par" data-d="6">${L.join('')}</g>` + B.map((b, i) => `<g class="par" data-d="${(4 + b.r / 6).toFixed(1)}"><g class="pb" style="animation-delay:${(.15 + i * .03).toFixed(2)}s"><g class="float"><circle cx="${b.x + 4}" cy="${b.y + 5}" r="${b.r}" fill="#04050c" opacity=".5"/><circle cx="${b.x}" cy="${b.y}" r="${b.r}" fill="${cols[b.c]}" stroke="#04050c" stroke-width="2.5"/><circle cx="${b.x - b.r * .35}" cy="${b.y - b.r * .38}" r="${b.r * .22}" fill="#fff" opacity="${b.c === 2 ? 0 : .3}"/></g></g></g>`).join('') +
    `<g class="par" data-d="12" font-family="Unbounded,sans-serif" font-weight="800"><text x="260" y="203" text-anchor="middle" font-size="26" fill="#fff">DEV</text><text x="260" y="232" text-anchor="middle" font-size="15" fill="#fff" opacity=".85">31.4%</text></g>`;
  const h = $('#h1'); let k = 0;
  h.innerHTML = h.innerHTML.split('<br>').map(l => l.split(' ').map(w => `<span class="w" style="animation-delay:${(k++ * .09).toFixed(2)}s">${w}</span>`).join(' ')).join('<br>');
  if (!still) {
    const hero = $('.hero'); let raf = 0;
    hero.addEventListener('pointermove', e => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; const rc = hero.getBoundingClientRect(); const x = (e.clientX - rc.left) / rc.width - .5, y = (e.clientY - rc.top) / rc.height - .5; $$('#heroArt .par').forEach(g => { const d = +g.dataset.d; g.style.transform = `translate(${(-x * d * 2).toFixed(1)}px,${(-y * d * 2).toFixed(1)}px)`; }); }); });
    hero.addEventListener('pointerleave', () => $$('#heroArt .par').forEach(g => g.style.transform = ''));
  }
}

/* ===================== bảng hot ===================== */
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
    x.creator_close && ['n', 'Dev đã bán'],
    +x.cto_flag && ['g', 'CTO'],
  ].filter(Boolean),
});
/* bảng GMGN: mỗi lần làm mới chỉ gọi 1 chuỗi (chuỗi cũ nhất), các chuỗi khác dùng bản đã lưu, để không vượt giới hạn IP của GMGN */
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
  if (!rows.length) throw new Error('GMGN không trả dữ liệu');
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
      ? 'Nguồn: bảng trending của GMGN, kèm số ví KOL, smart money và cờ rủi ro (rug, wash trade, top 10, bundle). Tự làm mới mỗi 30 giây. Bấm một dòng để soi, bấm ☆ để theo dõi.'
      : 'Nguồn: token trending trên GeckoTerminal và token được boost trên DexScreener. GMGN đang không trả lời (có thể key bị giới hạn tạm thời) nên tạm dùng nguồn dự phòng.';
    if (rows.length) { S.prev = {}; S.hot.forEach(p => S.prev[p.baseToken.address] = p.priceUsd); S.hot = rows; }
    $('#liveTxt').textContent = `${S.hot.length} token · cập nhật ${new Date().toLocaleTimeString('vi-VN')}${ok < total && S.src !== 'gm' ? ` · ${total - ok}/${total} nguồn lỗi` : ''}`;
    renderHot(); renderTick();
  } catch (e) { $('#liveTxt').textContent = 'Không tải được dữ liệu: ' + e.message; }
}
function renderHot() {
  const tf = S.tf, lab = { m5: '5p', h1: '1h', h6: '6h', h24: '24h' }[tf];
  $('#thChg').textContent = lab; $('#thVol').textContent = 'Vol ' + lab;
  let rows = S.hot.filter(p => S.chain === 'all' || p.chainId === S.chain);
  const tx = p => (p.txns?.[tf]?.buys || 0) + (p.txns?.[tf]?.sells || 0);
  const f = { vol: p => p.volume?.[tf] || 0, chg: p => p.priceChange?.[tf] ?? -1e9, txn: tx, mc: p => p.marketCap || p.fdv || 0, new: p => p.pairCreatedAt || 0, kol: p => (p._kol || 0) * 1e3 + (p._sm || 0) }[S.sort];
  rows.sort((a, b) => f(b) - f(a)); rows = rows.slice(0, 60);
  const body = $('#hotBody');
  if (!rows.length) { body.innerHTML = `<tr><td colspan="12" class="mute" style="padding:28px 10px">${S.hot.length ? 'Chưa có token nào trên chuỗi này.' : '<span class="load">Đang gom dữ liệu</span>'}</td></tr>`; return; }
  body.innerHTML = rows.map((p, i) => {
    const b = p.baseToken, img = p.info?.imageUrl, t = p.txns?.[tf] || {}, pv = S.prev[b.address];
    const fl = pv && pv !== p.priceUsd ? (+p.priceUsd > +pv ? ' class="fu"' : ' class="fd"') : '';
    const w = WL.has(b.address);
    return `<tr data-ca="${esc(b.address)}"${fl}><td class="rank"><button type="button" class="star${w ? ' on' : ''}" data-star="${esc(b.address)}" aria-label="${w ? 'Bỏ theo dõi' : 'Theo dõi'} ${esc(b.symbol)}">${w ? '★' : '☆'}</button>${i + 1}</td>
      <td><div class="tk">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="ph2">${initials(b.symbol)}</span>`}<div><b>${esc(b.symbol)}</b><small>${esc(b.name)}</small></div>${p._boost ? `<span class="tag hot" title="DexScreener boost">⚡${esc(p._boost)}</span>` : ''}</div>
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

/* ===================== luồng KOL ===================== */
const FEED = { seen: new Set(), first: true, list: [] };
async function loadFeed() {
  const all = [];
  for (const c of ['solana', 'bsc']) { try { const d = await gm('/v1/user/kol', { chain: GC[c], limit: 50 }, 1); (d?.list || []).forEach(x => { x._c = c; all.push(x); }); } catch (e) {} }
  if (!all.length) { $('#feedTxt').textContent = 'Chưa lấy được dữ liệu'; return; }
  $('#feedBox').hidden = false;
  all.sort((a, b) => b.timestamp - a.timestamp); FEED.list = all;
  all.forEach(x => { if (x.maker && x.maker_info?.twitter_username) S.feedKols[x.maker] = '@' + x.maker_info.twitter_username; });
  $('#feedTxt').textContent = `${all.length} lệnh gần nhất · ${new Date().toLocaleTimeString('vi-VN')}`;
  const cnt = {};
  all.filter(x => x.side === 'buy' && Date.now() / 1000 - x.timestamp < 3600).forEach(x => { const k = x.base_address; cnt[k] = cnt[k] || { sym: x.base_token?.symbol, set: new Set(), usd: 0 }; cnt[k].set.add(x.maker); cnt[k].usd += +x.amount_usd || 0; });
  $('#hotk').innerHTML = Object.entries(cnt).filter(([, v]) => v.set.size > 1).sort((a, b) => b[1].set.size - a[1].set.size).slice(0, 8).map(([a, v]) => `<button type="button" data-ca="${esc(a)}">${esc(v.sym)} · ${v.set.size} KOL · ${usd(v.usd)}</button>`).join('') || '<span class="mute small">Chưa có token nào được từ 2 KOL mua trong 1 giờ qua.</span>';
  $('#feed').innerHTML = all.slice(0, 60).map(x => {
    const n = x.maker_info?.twitter_username ? '@' + x.maker_info.twitter_username : (x.maker_info?.name || short(x.maker));
    const av = x.maker_info?.avatar;
    return `<div class="fi" data-ca="${esc(x.base_address)}"><span class="sd ${x.side === 'buy' ? 'b' : 's'}">${x.side === 'buy' ? 'MUA' : 'BÁN'}</span><div class="who">${av ? `<img src="${esc(av)}" alt="" loading="lazy">` : ''}<div><b>${esc(n)}</b> <small>${x.side === 'buy' ? 'vào' : 'ra'} <b>${esc(x.base_token?.symbol || short(x.base_address))}</b> · ${esc(CH[x._c])}</small></div></div><div style="text-align:right"><b>${usd(x.amount_usd)}</b><br><small>${age(x.timestamp * 1000)} trước</small></div></div>`;
  }).join('');
  runAlerts(all);
}

/* ===================== watchlist ===================== */
const WL = {
  list: ld('soi.wl', []),
  has(ca) { return this.list.some(x => same(x.ca, ca)); },
  save() { sv('soi.wl', this.list); renderWL(); },
  add(o) { if (!this.has(o.ca) && !PLAN.isPro() && this.list.length >= FREE_WL) return openUpgrade(`Gói thường theo dõi tối đa ${FREE_WL} token. Premium không giới hạn.`); if (!this.has(o.ca)) { this.list.unshift(o); this.save(); toast('Đã thêm vào watchlist'); setTimeout(refreshWL, 50); } },
  remove(ca) { this.list = this.list.filter(x => !same(x.ca, ca)); this.save(); toast('Đã bỏ theo dõi'); },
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
  if (!WL.list.length) { box.innerHTML = '<div class="empty">Chưa theo dõi token nào. Bấm ☆ trên bảng hot hoặc nút Theo dõi trong báo cáo.</div>'; return; }
  box.innerHTML = WL.list.map(x => {
    const p = WL.live[x.ca.toLowerCase()], now = +p?.priceUsd, ch = x.p0 && now ? (now / x.p0 - 1) * 100 : NaN;
    return `<div class="wli" data-ca="${esc(x.ca)}">${x.img ? `<img src="${esc(x.img)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.sym)}</span>`}
      <div><b>${esc(x.sym)}</b> <span class="ch ${esc(x.chain)}">${esc(CH[x.chain] || x.chain)}</span>${x.level ? ` <span class="lv lv-${esc(x.level)}">${esc(x.score ?? '')}</span>` : ''}<small>theo dõi ${age(x.t)} trước · giá lúc đó ${price(x.p0)}</small></div>
      <div class="r"><b>${price(now)}</b><small>${pct(ch)} từ lúc theo dõi</small></div>
      <div class="r hide-s"><b>${usd(p?.marketCap || p?.fdv)}</b><small>24h ${pct(p?.priceChange?.h24)}</small></div>
      <div class="wla"><a class="btn" href="https://gmgn.ai/${GC[x.chain]}/token/${esc(x.ca)}" target="_blank" rel="noopener">Mua</a><button type="button" class="btn" data-unwl="${esc(x.ca)}" aria-label="Bỏ theo dõi ${esc(x.sym)}">✕</button></div></div>`;
  }).join('');
}

/* ===================== cảnh báo ===================== */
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
  if (FEED.first) { FEED.first = false; list.forEach(x => FEED.seen.add(x.transaction_hash)); return; }  // không báo lại lệnh cũ khi vừa mở trang
  const name = x => x.maker_info?.twitter_username ? '@' + x.maker_info.twitter_username : short(x.maker);
  for (const x of fresh) {
    if (FEED.seen.has(x.transaction_hash)) continue; FEED.seen.add(x.transaction_hash);
    const sym = x.base_token?.symbol || short(x.base_address);
    if (c.wl && WL.has(x.base_address)) fire('wl:' + x.transaction_hash, `KOL mua ${sym} trong watchlist`, `${name(x)} vừa mua ${usd(x.amount_usd)} ${sym}`, x.base_address);
    if (c.top !== false && PLAN.isPro() && TOP.rank?.includes(x.maker)) fire('top:' + x.transaction_hash, `KOL top ${TOP.rank.indexOf(x.maker) + 1} vừa mua ${sym}`, `${name(x)} mua ${usd(x.amount_usd)} · ${CH[x._c]}`, x.base_address);
    if (c.mine && S.kols.some(k => same(k.addr, x.maker))) fire('mine:' + x.transaction_hash, `${S.kols.find(k => same(k.addr, x.maker)).name} vừa mua ${sym}`, `${usd(x.amount_usd)} · ${CH[x._c]}`, x.base_address);
  }
  if (c.multi) {
    const g = {};
    fresh.forEach(x => { (g[x.base_address] = g[x.base_address] || { sym: x.base_token?.symbol, set: new Set() }).set.add(name(x)); });
    for (const [ca, v] of Object.entries(g)) if (v.set.size >= 3) fire('multi:' + ca + ':' + Math.floor(Date.now() / 9e5), `${v.set.size} KOL cùng mua ${v.sym} trong 15 phút`, [...v.set].slice(0, 6).join(', '), ca);
  }
}
function renderAlertLog() {
  const b = $('#alLog'); if (!b) return;
  b.innerHTML = (AL.log || []).map(a => `<div class="fi" data-ca="${esc(a.ca)}"><span class="sd b">🔔</span><div><b>${esc(a.title)}</b><br><small>${esc(a.text)}</small></div><small>${age(a.t)} trước</small></div>`).join('') || '<p class="mute small">Chưa có cảnh báo nào trong lần mở trang này.</p>';
}

/* ===================== danh sách KOL ===================== */
function renderKols() {
  const body = $('#kolBody');
  if (!S.kols.length) { body.innerHTML = `<tr><td colspan="5" style="padding:16px 0"><div class="empty">Chưa có ví nào. Thêm ví KOL bạn tin là thật, hoặc bấm “Lấy KOL từ GMGN” để nạp các ví đang hoạt động.</div></td></tr>`; return; }
  const rows = S.kols.map((k, i) => ({ k, i, h: S.hits[k.addr] || [] })).sort((a, b) => b.h.length - a.h.length);
  body.innerHTML = rows.map(({ k, i, h }) => `<tr><td><b>${esc(k.name)}</b>${k.x ? `<br><a href="https://x.com/${esc(k.x.replace(/^@/, ''))}" target="_blank" rel="noopener" style="font-size:13px">${esc('@' + k.x.replace(/^@/, ''))}</a>` : ''}</td><td>${k.chain === 'solana' ? '<span class="ch solana">Solana</span>' : '<span class="ch bsc">EVM</span>'}</td><td><button type="button" class="btn" data-copy="${esc(k.addr)}" style="font-size:13px">${esc(short(k.addr))}</button></td><td class="r">${h.length ? h.slice(0, 4).map(x => `<button type="button" class="tag hot" data-ca="${esc(x.ca)}" style="border:0;cursor:pointer">${esc(x.sym)}</button>`).join(' ') : '<span class="mute">–</span>'}</td><td class="r"><button type="button" class="btn" data-del="${i}" aria-label="Xoá ${esc(k.name)}">Xoá</button></td></tr>`).join('');
}
const addK = (name, addr, x) => { addr = (addr || '').trim(); const chain = isEvm(addr) ? 'evm' : isSol(addr) ? 'solana' : null; if (!chain || !name) return false; if (S.kols.some(k => same(k.addr, addr))) return false; S.kols.push({ name: String(name).trim(), addr, chain, x: (x || '').trim() }); return true; };

/* ===================== gần đây ===================== */
function addRecent(R) {
  const sym = tokenMeta(R).sym;
  S.recent = [{ ca: R.ca, sym }, ...S.recent.filter(r => r.ca !== R.ca)].slice(0, 8); sv('soi.recent', S.recent); renderRecent();
}
function addRecentW(a) { S.recent = [{ ca: a, sym: '👛 ' + short(a) }, ...S.recent.filter(r => r.ca !== a)].slice(0, 8); sv('soi.recent', S.recent); renderRecent(); }
function renderRecent() { $('#recent').innerHTML = S.recent.map(r => `<button type="button" class="chip" data-ca="${esc(r.ca)}">${esc(r.sym || short(r.ca))}</button>`).join(''); }

/* ===================== sự kiện ===================== */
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
    if (ps.length) { const seen = new Set(); S.hot = ps.filter(p => !seen.has(p.baseToken.address) && seen.add(p.baseToken.address)); S.chain = 'all'; setSeg('#chainSeg', 'all'); renderHot(); $('#liveTxt').textContent = `Narrative “${m.name || b.dataset.slug}” · ${S.hot.length} token · bảng quay về trending ở lần làm mới tới`; }
  } catch (err) { toast('Không tải được narrative này'); }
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
  const d = e.target.closest('[data-del]'); if (d) { S.kols.splice(+d.dataset.del, 1); sv('soi.kols', S.kols); renderKols(); toast('Đã xoá'); }
});
$('#addKol').onclick = () => { $('#kolForm').reset(); $('#dlgKol').showModal(); };
$('#kAddr').addEventListener('input', e => { const v = e.target.value.trim(); if (isEvm(v)) $('#kChain').value = 'evm'; else if (isSol(v)) $('#kChain').value = 'solana'; });
$('#kolForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; if (!addK($('#kName').value, $('#kAddr').value, $('#kX').value)) { e.preventDefault(); toast('Ví không hợp lệ hoặc đã có'); return; } sv('soi.kols', S.kols); renderKols(); toast('Đã thêm'); });
$('#bulkKol').onclick = () => { $('#bulkIn').value = ''; $('#dlgBulk').showModal(); };
$('#bulkForm').addEventListener('submit', e => {
  if (e.submitter?.value !== 'ok') return; const t = $('#bulkIn').value.trim(); let n = 0;
  try { const a = JSON.parse(t); if (Array.isArray(a)) a.forEach(k => { if (addK(k.name, k.addr, k.x)) n++; }); }
  catch (err) { t.split(/\n+/).forEach(l => { const p = l.split(/[,\t;|]+/).map(s => s.trim()); if (p.length >= 2 && addK(p[0], p[1], p[2])) n++; }); }
  sv('soi.kols', S.kols); renderKols(); toast(`Đã nhập ${n} ví`);
});
$('#expKol').onclick = () => copy(JSON.stringify(S.kols));
$('#gmKol').onclick = () => {
  let n = 0; const seen = new Set();
  FEED.list.forEach(x => { const h = x.maker_info?.twitter_username; if (!h || seen.has(x.maker)) return; seen.add(x.maker); if (addK('@' + h, x.maker, '@' + h)) n++; });
  sv('soi.kols', S.kols); renderKols(); toast(n ? `Đã thêm ${n} ví KOL từ GMGN` : 'Chưa có ví mới, đợi luồng KOL tải xong');
};

/* cài đặt */
$('#openSet').onclick = () => { $('#sGmgn').value = KEYS.gmgn || ''; $('#dlgSet').showModal(); };
$('#setForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; KEYS.gmgn = $('#sGmgn').value.trim(); sv('soi.keys', KEYS); GMGN.key = KEYS.gmgn || GMGN.key; toast('Đã lưu'); });
$('#openAl').onclick = () => {
  const c = AL.cfg; $('#aTok').value = c.tgToken || ''; $('#aChat').value = c.tgChat || ''; $('#aNotify').checked = !!c.notify; $('#aWl').checked = c.wl !== false; $('#aMulti').checked = c.multi !== false; $('#aMine').checked = c.mine !== false; $('#aSmart').checked = c.smart !== false; $('#aTop').checked = c.top !== false; $('#aMin').value = c.minUsd ?? 100;
  const pro = PLAN.isPro(); ['#aSmart', '#aTop', '#aTok', '#aChat', '#aTest'].forEach(s => $(s).disabled = !pro); if (!pro) { $('#aSmart').checked = $('#aTop').checked = false; } $('#alPro').hidden = pro;
  renderAlertLog(); $('#dlgAl').showModal();
};
$('#aNotify').addEventListener('change', async e => { if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p !== 'granted') { e.target.checked = false; toast('Trình duyệt chưa cho phép thông báo'); } } });
$('#aTest').onclick = () => { if (!PLAN.isPro()) return openUpgrade(); saveAl(); if (!tgSend('✅ soi. đã kết nối Telegram. Cảnh báo KOL sẽ gửi vào đây khi trang đang mở.')) toast('Điền bot token và chat id trước'); else toast('Đã gửi tin thử, kiểm tra Telegram'); };
function saveAl() { AL.cfg = { tgToken: $('#aTok').value.trim(), tgChat: $('#aChat').value.trim(), notify: $('#aNotify').checked, wl: $('#aWl').checked, multi: $('#aMulti').checked, mine: $('#aMine').checked, smart: $('#aSmart').checked, top: $('#aTop').checked, minUsd: +$('#aMin').value || 0 }; sv('soi.alerts', AL.cfg); }
$('#alForm').addEventListener('submit', e => { if (e.submitter?.value !== 'ok') return; saveAl(); toast('Đã lưu cảnh báo'); });

/* ===================== khởi động ===================== */
renderRecent(); renderKols(); renderHot(); renderWL();
loadMetas(); loadHot(); loadFeed().then(() => setTimeout(() => loadTop(), 3000)); setTimeout(() => loadSmart(), 1500); refreshWL();
setInterval(() => { if (!document.hidden) loadHot(); }, 30000);
// tab ẩn: chỉ đọc luồng KOL khi đã bật cảnh báo (để không lỡ), và đọc thưa hơn để đỡ tốn lượt GMGN
const alertsOn = () => !!(AL.cfg.notify || (AL.cfg.tgToken && AL.cfg.tgChat));
let feedTick = 0;
setInterval(() => { feedTick++; if (!document.hidden || (alertsOn() && feedTick % 2 === 0)) loadFeed(); }, 30000);
setInterval(() => { if (!document.hidden || (alertsOn() && AL.cfg.smart !== false)) loadSmart(); }, 45000);
setInterval(() => { if (!document.hidden) loadTop(); }, 6e5);
setInterval(() => { if (!document.hidden) refreshWL(); }, 30000);
setInterval(() => { if (!document.hidden) loadMetas(); }, 120000);
{ const h0 = decodeURIComponent(location.hash.slice(1)); if (isEvm(h0) || isSol(h0)) check(h0); }
setInterval(() => $$('.cd[data-at]').forEach(e => { e.textContent = Math.max(0, Math.ceil((+e.dataset.at - Date.now()) / 1000)); }), 1000);
