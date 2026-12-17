/* soi. callout — luồng "call out": ai đó gọi một token, hệ thống chụp lại giá và vốn hoá lúc gọi
 * rồi theo dõi token đã x bao nhiêu từ đó.
 * Nguồn chính: soi. tự đọc bài gọi kèo trên X (/api/xcall: twitterapi.io + DexScreener + GeckoTerminal),
 *   ghép với ví onchain của KOL để biết họ mua trước khi gọi, còn cầm hay đã xả (GMGN wallet_activity).
 * Chạy song song: GMGN Call-out. Pump.fun chính thức nếu có PUMPFUN_API_KEY. */
const CO = { chain: 'sol', tab: 'all', src: 'x', list: [], next: '', busy: false, at: 0, rec: {}, lb: null, lbAt: 0 };
const PF = { on: null };
const XC = { on: null, data: null, at: 0, px: JSON.parse(localStorage.getItem('soi.xpx') || '{}'), hold: {}, gtQ: [], gtBusy: false, holdQ: [], holdBusy: false };
const pick = (o, ks) => { for (const k of ks) { const v = k.split('.').reduce((a, b) => a == null ? a : a[b], o); if (v != null && v !== '') return v; } return undefined; };
const toMs = v => { v = +v; return !v ? 0 : v < 1e12 ? v * 1000 : v; };
async function pfGet(qs) { const r = await J('/api/pumpfun?' + new URLSearchParams(qs), {}, 15000); if (!r.ok) throw new Error(r.configured === false ? 'Chưa cài key Pump.fun' : (r.error || 'Pump.fun lỗi ' + (r.status || ''))); return r.data; }
async function pfInit() {
  if (!/^https?:$/.test(location.protocol)) { PF.on = false; XC.on = false; return; }
  const [p, x] = await Promise.all([J('/api/pumpfun?p=ping', {}, 6000).catch(() => ({})), J('/api/xcall?p=ping', {}, 6000).catch(() => ({}))]);
  PF.on = !!p.configured; XC.on = !!x.configured;
  const pb = $('#coSrc [data-v="auto"]'); if (pb) pb.hidden = !PF.on;
  const xb = $('#coSrc [data-v="x"]'); if (xb) xb.hidden = !XC.on;
  $('#coSrc').hidden = !(PF.on || XC.on);
  if (!XC.on && CO.src === 'x') { CO.src = PF.on ? 'auto' : 'gmgn'; setSeg('#coSrc', CO.src); }
}

/* ===== Nguồn X của soi. ===== */
async function xcLoad(force) {
  if (XC.data && !force && Date.now() - XC.at < 6e4) return XC.data;
  const d = await J('/api/xcall', {}, 65000);
  if (!d.ok) throw new Error(d.error || 'Nguồn X lỗi');
  XC.data = d; XC.at = Date.now();
  return d;
}
/* một call trên X → cùng dạng với GMGN để dùng chung giao diện */
function xNorm(c) {
  const k = c.id + ':' + c.ca, px = XC.px[k];
  let mcCall = c.mc_call, mult = c.x, peak = c.peak_x, est = c.est;
  if (px && px.p > 0 && c.price_now > 0 && (mcCall == null || est)) { mcCall = c.mc_now * px.p / c.price_now; mult = c.price_now / px.p; peak = Math.max(1, Math.max(px.h || 0, c.price_now) / px.p); est = false; }
  return {
    source: 'x', ulid: k, xid: c.id, call_wallet: 'x:' + c.handle, display_name: c.name || c.handle, profile_image_url: c.avatar, twitter_username: c.handle,
    caller_follower_count: c.followers, is_kol: c.kol, wallets: c.wallets || [], create_time: c.t, call_thesis: { source_content: c.text }, url: c.url,
    call_token: c.ca, token_symbol: c.sym, token_logo: c.logo, launchpad_platform: /pump/.test(c.dex || '') ? (c.dex === 'pumpfun' ? 'Pump.fun (curve)' : 'PumpSwap') : (c.dex || ''),
    token_creation_timestamp: c.created ? c.created / 1000 : 0, call_mc: mcCall, token_market_cap: c.mc_now, multiplier: mult, peak_x: peak, est, early: c.early,
    mentions: c.mentions, likes: c.likes, views: c.views, pool: c.pool, price_now: c.price_now, t: c.t,
  };
}
/* giá lúc gọi còn thiếu: trình duyệt tự hỏi GeckoTerminal (giới hạn theo IP của từng người), lưu lại vì giá lúc gọi không đổi */
function xFillPrices(L) {
  for (const x of L) if (x.source === 'x' && (x.call_mc == null || x.est) && x.pool && !XC.px[x.ulid] && !XC.gtQ.some(q => q.ulid === x.ulid)) XC.gtQ.push(x);
  if (!XC.gtBusy) xGtRun();
}
async function xGtRun() {
  XC.gtBusy = true;
  const cache = {};
  while (XC.gtQ.length) {
    const x = XC.gtQ.shift();
    try {
      const list = cache[x.pool] || (cache[x.pool] = await J(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${x.pool}/ohlcv/minute?aggregate=15&limit=1000&currency=usd`, {}, 10000).then(d => (d?.data?.attributes?.ohlcv_list || []).map(r => r.map(Number)).sort((a, b) => a[0] - b[0])));
      if (list.length) {
        const s = Math.floor(x.t / 1000);
        let i = list.findIndex(r => r[0] + 900 > s); if (i < 0) i = list.length - 1;
        const early = s < list[0][0], c = list[early ? 0 : i];
        const p = early ? c[1] : (s - c[0] < 450 ? c[1] : c[4]);
        let h = 0; for (let j = early ? 0 : i; j < list.length; j++) h = Math.max(h, list[j][2]);
        if (p > 0) { XC.px[x.ulid] = { p, h, early }; const keys = Object.keys(XC.px); if (keys.length > 600) delete XC.px[keys[0]]; localStorage.setItem('soi.xpx', JSON.stringify(XC.px)); }
      }
    } catch (e) { if (/429/.test(e.message)) { await new Promise(r => setTimeout(r, 30000)); } }
    if (CO.from === 'x') { CO.list = CO.list.map(y => y.source === 'x' && y.ulid === x.ulid ? xNorm(XC.data.calls.find(c => c.id + ':' + c.ca === y.ulid)) : y); xRender(); }
    await new Promise(r => setTimeout(r, 2600));
  }
  XC.gtBusy = false;
}
let xRenderT = 0;
function xRender() { clearTimeout(xRenderT); xRenderT = setTimeout(renderCallout, 400); }
/* KOL có ví công khai: mua trước khi gọi không, còn cầm hay đã xả (GMGN wallet_activity) */
function xQueueHold(L) {
  for (const x of L.slice(0, 30)) if (x.source === 'x' && x.wallets?.length) { const k = x.wallets[0] + ':' + x.call_token; if (!XC.hold[k] && !XC.holdQ.includes(k)) XC.holdQ.push(k); }
  if (!XC.holdBusy) xHoldRun();
}
async function xHoldRun() {
  XC.holdBusy = true;
  while (XC.holdQ.length) {
    const k = XC.holdQ.shift(), [w, ca] = k.split(':');
    try {
      const d = await gm('/v1/user/wallet_activity', { chain: 'sol', wallet_address: w, token_address: ca, limit: 100 }, 1);
      const A = (d?.activities || []).filter(a => (a.token?.address || ca) === ca);
      const buy = A.filter(a => a.event_type === 'buy'), sell = A.filter(a => a.event_type === 'sell');
      const qb = buy.reduce((s, a) => s + (+a.token_amount || 0), 0), qs = sell.reduce((s, a) => s + (+a.token_amount || 0), 0);
      const ub = buy.reduce((s, a) => s + (+a.cost_usd || 0), 0), us = sell.reduce((s, a) => s + (+a.cost_usd || 0), 0);
      XC.hold[k] = { n: A.length, firstBuy: buy.length ? Math.min(...buy.map(a => +a.timestamp)) * 1000 : 0, lastSell: sell.length ? Math.max(...sell.map(a => +a.timestamp)) * 1000 : 0, firstSell: sell.length ? Math.min(...sell.map(a => +a.timestamp)) * 1000 : 0, qb, qs, ub, us, soldPct: qb ? Math.min(1, qs / qb) : (qs ? 1 : 0) };
    } catch (e) { XC.hold[k] = { err: true }; if (gmBanned()) break; }
    xRender();
  }
  XC.holdBusy = false;
}
function xHoldTxt(x) {
  if (!x.wallets?.length) return '';
  const h = XC.hold[x.wallets[0] + ':' + x.call_token];
  if (!h) return '<span class="mute">Đang soi ví của người gọi</span>';
  if (h.err) return '<span class="mute">Chưa đọc được ví</span>';
  if (!h.n) return '<span class="mute">Ví công khai không mua token này</span>';
  const pre = h.firstBuy && h.firstBuy < x.create_time ? `<span class="dn">Mua trước khi gọi ${age(Date.now() - (x.create_time - h.firstBuy))}</span>` : h.firstBuy ? '<span class="up">Mua sau khi gọi</span>' : '';
  const dump = h.soldPct >= 0.95 ? `<span class="dn">Đã xả hết${h.lastSell ? ' ' + age(h.lastSell) + ' trước' : ''}${h.firstSell && h.firstSell - x.create_time < 36e5 && h.firstSell > x.create_time ? ' (bán trong 1 giờ sau khi gọi)' : ''}</span>` : h.soldPct > 0.05 ? `<span class="yel">Đã bán ${pc(h.soldPct)}</span>` : '<span class="up">Còn cầm</span>';
  const pnl = h.us - h.ub;
  return `${pre}${dump}${h.ub ? `<span>Mua ${usd(h.ub)}${h.us ? ` · bán ${usd(h.us)} (<span class="${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${usd(pnl)}</span>)` : ''}</span>` : ''}`;
}
function renderXBoard() {
  const pro = PLAN.isPro(), B = XC.data?.board || [];
  const arr = B.map((b, i) => `<button type="button" class="coby" data-w="x:${esc(b.handle)}"><span class="rank">${i + 1}</span>${b.avatar ? `<img src="${esc(b.avatar)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}<span><b>${esc(b.name || b.handle)}</b>${b.kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>${b.n} call · ${pc(b.hit2)} chạm x2 · đỉnh trung vị x${b.med_peak.toFixed(1)} · điểm ${b.score}</small></span>${coMult(b.med_x)}</button>`);
  $('#coTop').innerHTML = !arr.length ? '<p class="mute small">Cần thêm call có giá để xếp hạng.</p>' : (pro ? arr.slice(0, 20).join('') : arr.slice(0, 3).join('') + (arr.length > 3 ? lockBox(arr.slice(3, 6).join(''), `Còn ${arr.length - 3} người gọi trong bảng xếp hạng`, 'Bảng 7 ngày: tỷ lệ chạm x2, đỉnh trung vị, ai mua trước khi gọi và ai xả') : ''));
  const h = $('#coTopH'); if (h) h.textContent = 'Bảng người gọi trên X, 7 ngày';
}
/* hồ sơ người gọi trên X */
function openXCaller(handle) {
  const dl = $('#dlgCo'); if (!dl.open) dl.showModal();
  const L = (XC.data?.calls || []).filter(c => c.handle === handle).map(xNorm);
  const b = (XC.data?.board || []).find(r => r.handle === handle) || {};
  const x0 = L[0] || {};
  xQueueHold(L);
  const pro = PLAN.isPro();
  const tr = L.map(x => `<tr data-ca="${esc(x.call_token)}"><td><b>${esc(x.token_symbol || short(x.call_token))}</b><br><small class="mute">${age(x.create_time)} trước${x.url ? ` · <a href="${esc(x.url)}" target="_blank" rel="noopener">bài gốc</a>` : ''}</small></td><td class="r">${usd(x.call_mc)}${x.est ? '<br><small class="mute">ước tính</small>' : ''}</td><td class="r">${usd(coNowMc(x))}</td><td class="r">${coMult(x.multiplier)}${x.peak_x ? `<br><small class="mute">đỉnh x${x.peak_x.toFixed(1)}</small>` : ''}</td><td class="r small">${x.wallets?.length ? xHoldTxt(x) : '<span class="mute">chưa biết ví</span>'}</td></tr>`);
  $('#coRec').innerHTML = `<h3>${esc(x0.display_name || handle)} ${x0.is_kol ? '<span class="cls" style="--c:var(--pink)">KOL</span>' : ''}</h3>
    <div class="addr"><a class="pill" href="https://x.com/${esc(handle)}" target="_blank" rel="noopener">@${esc(handle)}</a>${x0.caller_follower_count ? `<span class="pill">${num(x0.caller_follower_count, 0)} follow</span>` : ''}${(x0.wallets || []).map(w => `<button type="button" class="pill" data-wallet="${esc(w)}">Soi ví ${esc(short(w))}</button>`).join('')}</div>
    ${b.n ? `<div class="cosum"><div><small>7 ngày</small><b>${b.n} call có giá</b><span>${pc(b.hit2)} chạm x2 · đỉnh trung vị x${b.med_peak.toFixed(1)}</span></div><div><small>Hiện tại</small><b>${pc(b.alive)} còn trên giá gọi</b><span>Trung vị ${coMult(b.med_x)} · điểm ${b.score}/100${b.best ? ` · tốt nhất ${esc(b.best.sym)} x${b.best.peak_x.toFixed(1)}` : ''}</span></div></div>` : ''}
    ${x0.wallets?.length ? '' : '<p class="small mute">Chưa ghép được ví onchain của tài khoản này, nên chưa biết họ mua trước hay đã xả.</p>'}
    ${tr.length ? `<div class="tscroll"><table class="dtb"><thead><tr><th>Token</th><th class="r">Vốn hoá lúc gọi</th><th class="r">Hiện tại</th><th class="r">Từ lúc gọi</th><th class="r">Ví người gọi</th></tr></thead><tbody>${(pro ? tr : tr.slice(0, 5)).join('')}${!pro && tr.length > 5 ? `<tr class="lockcta"><td colspan="5"><b>🔒 Còn ${tr.length - 5} call nữa</b><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Mở Premium</button></td></tr>` : ''}</tbody></table></div>` : '<p class="mute small">Chưa có call nào trong 7 ngày.</p>'}`;
  XC.openH = handle;
}
/* call trên X cho một token (dùng trong báo cáo token) */
async function loadXCoin(R, draw) {
  if (XC.on === null) await pfInit();
  if (!XC.on) return;
  try { await xcLoad(); R.xCalls = (XC.data.calls || []).filter(c => c.ca === R.ca).map(xNorm); draw(); if (R.xCalls.length) { xFillPrices(R.xCalls); xQueueHold(R.xCalls); } } catch (e) {}
}
function xCoinBlock(R) {
  const L = R.xCalls; if (!L?.length) return '';
  const pro = PLAN.isPro();
  const rows = L.sort((a, b) => a.create_time - b.create_time).map(x => `<div class="kolrow"><b><a href="${esc(x.url)}" target="_blank" rel="noopener">@${esc(x.twitter_username)}</a>${x.is_kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}</b><span class="small">${age(x.create_time)} trước · gọi ở ${usd(x.call_mc)} ${coMult(x.multiplier)}</span>${x.wallets?.length ? `<span class="small">${xHoldTxt(x)}</span>` : ''}</div>`);
  return `<h4 style="margin:14px 0 6px">Ai đã gọi token này trên X (${L.length})</h4>${pro ? rows.join('') : rows.slice(0, 3).join('') + (rows.length > 3 ? lockBox(rows.slice(3, 5).join(''), `Còn ${rows.length - 3} người gọi nữa`, 'Xem ai gọi sớm nhất, ai mua trước khi gọi và ai đã xả') : '')}`;
}
/* một callout của Pump.fun → cùng dạng với GMGN để dùng chung giao diện */
function pfNorm(c) {
  const co = c.position?.callout || c.callout || c;
  const au = c.author || co.author || {};
  const mint = pick(c, ['coinMint', 'mint']) || pick(co, ['coinMint', 'mint']);
  if (!mint) return null;
  const wallet = pick(c, ['position.userId', 'userId']) || pick(co, ['userId']) || au.userId || '';
  return {
    source: 'pump', ulid: String(pick(co, ['calloutId', 'id']) || mint + wallet + pick(co, ['createdAt'])),
    call_wallet: wallet, display_name: pick(c, ['position.userName', 'userName']) || au.userName || pick(co, ['userName', 'username']) || '',
    profile_image_url: au.profileImage || pick(c, ['position.profileImage']) || '',
    call_token: mint, token_symbol: pick(c, ['symbol', 'coinSymbol']) || pick(co, ['symbol', 'coinSymbol']) || '', token_name: pick(c, ['coinName', 'name']) || '',
    call_mc: pick(co, ['marketCap', 'marketCapUsd', 'calloutMarketCap', 'calloutMarketCapUsd']) ?? c.marketCap,
    call_price: pick(co, ['calloutPriceUsd']), multiplier: pick(co, ['multiple', 'multiplier']),
    create_time: toMs(pick(co, ['createdAt', 'timestamp']) || pick(c, ['createdAt'])),
    call_thesis: { source_content: pick(co, ['thesis', 'text', 'content']) || '' },
    tail: pick(co, ['tailBuyers']), tailUsd: pick(co, ['tailVolumeUsd']),
    launchpad_platform: 'Pump.fun', chain: c.chain || 'solana',
  };
}
/* bổ sung logo, vốn hoá hiện tại và hệ số x từ DexScreener */
async function pfEnrich(L) {
  const sol = L.filter(x => !x.chain || /sol/i.test(x.chain)).map(x => x.call_token);
  let ds = {}; try { ds = await dsTokens('solana', [...new Set(sol)].slice(0, 90)); } catch (e) {}
  for (const x of L) {
    const p = ds[x.call_token.toLowerCase()]; if (!p) continue;
    x.token_logo = x.token_logo || p.info?.imageUrl || '';
    x.token_symbol = x.token_symbol || p.baseToken?.symbol;
    x.token_market_cap = p.marketCap || p.fdv || null;
    if (!(+x.multiplier) && +x.call_mc && x.token_market_cap) x.multiplier = x.token_market_cap / +x.call_mc;
    if (!(+x.multiplier) && +x.call_price && +p.priceUsd) x.multiplier = +p.priceUsd / +x.call_price;
  }
  return L;
}
const CO_FREE = 12;
// vốn hoá hiện tại suy từ hệ số x của GMGN để khớp với cột 'từ lúc gọi'
const coNowMc = x => +x.call_mc && +x.multiplier ? +x.call_mc * +x.multiplier : +x.token_market_cap;
const coMult = m => { m = +m; if (!isFinite(m) || !m) return '<span class="mute">–</span>'; const c = m >= 2 ? 'var(--yel)' : m >= 1 ? 'var(--grn)' : 'var(--red)'; return `<b class="cmult" style="--c:${c}">${m >= 1 ? 'x' + (m >= 10 ? m.toFixed(0) : m.toFixed(2)) : '-' + Math.round((1 - m) * 100) + '%'}</b>`; };

async function loadCallout(more) {
  if (CO.busy) return; CO.busy = true;
  $('#coTxt').textContent = 'Đang tải call out';
  try {
    if (PF.on === null) await pfInit();
    if (CO.src === 'x' && XC.on && CO.chain === 'sol') {
      try {
        const d = await xcLoad(!more && Date.now() - XC.at > 6e4);
        let L = (d.calls || []).map(xNorm);
        if (CO.tab === 'kol') L = L.filter(x => x.is_kol);
        if (CO.tab === 'hold') L = L.filter(x => x.wallets?.length);
        CO.list = L; CO.next = ''; CO.at = Date.now(); CO.from = 'x';
        $('#coTxt').textContent = `${L.length} call trên X trong 7 ngày, từ ${num(d.tweets, 0)} bài có CA · cập nhật ${age(d.updated)} trước`;
        CO.busy = false; renderCallout(); xFillPrices(L); xQueueHold(L.filter(x => x.is_kol)); return;
      } catch (e) { CO.xErr = e.message; }   // lỗi thì rơi xuống GMGN
    }
    const usePf = PF.on && CO.tab === 'all' && CO.src !== 'gmgn' && CO.chain === 'sol';
    if (usePf) {
      try {
        const d = await pfGet({ p: 'feed', limit: 50, ...(more && CO.next ? { cursor: CO.next } : {}) });
        const raw = d?.coins || d?.items || d?.callouts || (Array.isArray(d) ? d : []);
        const L = await pfEnrich(raw.map(pfNorm).filter(x => x && (!x.chain || /sol/i.test(x.chain))));
        CO.list = more ? [...CO.list, ...L.filter(x => !CO.list.some(y => y.ulid === x.ulid))] : L;
        CO.next = d?.nextCursor || d?.cursor || ''; CO.at = Date.now(); CO.from = 'pump';
        $('#coTxt').textContent = `${CO.list.length} call out mới nhất trên Pump.fun · ${new Date().toLocaleTimeString('vi-VN')}`;
        CO.busy = false; renderCallout(); loadPfBoard(); return;
      } catch (e) { CO.pfErr = e.message; }   // lỗi thì rơi xuống GMGN
    }
    const body = { chains: [CO.chain], limit: 50 };
    if (CO.tab === 'kol') body.only_kol = true;
    if (CO.tab === 'hold') body.min_holding_usd = 100;
    if (more && CO.next) body.page_token = CO.next;
    const d = await gm('/v1/callout/global', {}, 1, body);
    const L = d?.list || [];
    CO.list = more ? [...CO.list, ...L.filter(x => !CO.list.some(y => y.ulid === x.ulid))] : L;
    CO.next = d?.next_page_token || '';
    CO.at = Date.now(); CO.from = 'gmgn';
    $('#coTxt').textContent = `${CO.list.length} call out mới nhất (GMGN${CO.xErr && CO.src === 'x' ? ', nguồn X đang lỗi' : ''}${CO.pfErr ? ', Pump.fun đang lỗi' : ''}) · ${new Date().toLocaleTimeString('vi-VN')}`;
  } catch (e) { $('#coTxt').textContent = gmBanned() ? 'GMGN đang giới hạn key, thử lại sau 1 phút' : 'Chưa tải được call out: ' + e.message; }
  CO.busy = false;
  renderCallout();
}

function coItem(x) {
  const name = x.display_name || x.twitter_name || x.username || short(x.call_wallet);
  const txt = x.call_thesis?.source_content || '';
  const hold = +x.current_holding_usd || 0, pnl = +x.current_pnl_usd || 0;
  if (x.source === 'x') return coItemX(x, name, txt);
  return `<article class="co">
    <header><button type="button" class="coby" data-w="${esc(x.call_wallet)}">${x.profile_image_url || x.wallet_avatar ? `<img src="${esc(x.profile_image_url || x.wallet_avatar)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph2',textContent:'${initials(name)}'}))">` : `<span class="ph2">${initials(name)}</span>`}<span><b>${esc(name)}</b>${x.is_kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>${x.twitter_username ? '@' + esc(x.twitter_username) + ' · ' : ''}${x.caller_follower_count != null ? num(+x.caller_follower_count || 0, 0) + ' follow · ' : ''}${x.create_time ? age(+x.create_time) + ' trước' : ''}${x.source === 'pump' ? ' · Pump.fun' : ''}</small></span></button>${coMult(x.multiplier)}</header>
    ${txt ? `<p class="cotx">${esc(txt.length > 280 ? txt.slice(0, 280) + '…' : txt)}</p>` : ''}
    <button type="button" class="cotk" data-ca="${esc(x.call_token)}"><span class="tk">${x.token_logo ? `<img src="${esc(x.token_logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.token_symbol)}</span>`}<span><b>${esc(x.token_symbol || short(x.call_token))}</b><small>${esc(x.launchpad_platform || '')}${x.token_creation_timestamp ? ' · token ' + age(x.token_creation_timestamp * 1000) + ' tuổi' : ''}</small></span></span>
      <span class="comc"><small>Lúc gọi</small><b>${usd(x.call_mc)}</b></span><span class="comc"><small>Hiện tại</small><b>${usd(coNowMc(x))}</b></span></button>
    <footer>${x.source === 'pump' ? `${+x.tail ? `<span><b>${num(+x.tail, 0)}</b> người mua theo${+x.tailUsd ? ` (${usd(x.tailUsd)})` : ''}</span>` : ''}<a href="https://pump.fun/coin/${esc(x.call_token)}" target="_blank" rel="noopener">Xem trên Pump.fun</a>` : hold >= 1 ? `<span>Người gọi còn cầm <b>${usd(hold)}</b>${pnl ? ` (<span class="${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${usd(pnl)}</span>)` : ''}</span>` : '<span class="mute">Người gọi không cầm token này</span>'}${+x.callback_count ? `<span>${x.callback_count} người gọi theo</span>` : ''}${x.is_safe === 'risk' ? '<span class="dn">Token có rủi ro bảo mật</span>' : ''}<button type="button" class="btn" data-ca="${esc(x.call_token)}">Soi CA</button></footer>
  </article>`;
}

function coItemX(x, name, txt) {
  const img = x.profile_image_url ? `<img src="${esc(x.profile_image_url)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph2',textContent:'${initials(name)}'}))">` : `<span class="ph2">${initials(name)}</span>`;
  return `<article class="co">
    <header><button type="button" class="coby" data-w="${esc(x.call_wallet)}">${img}<span><b>${esc(name)}</b>${x.is_kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>@${esc(x.twitter_username)} · ${num(+x.caller_follower_count || 0, 0)} follow · ${age(x.create_time)} trước · X</small></span></button>${coMult(x.multiplier)}</header>
    ${txt ? `<p class="cotx">${esc(txt.length > 280 ? txt.slice(0, 280) + '…' : txt)}</p>` : ''}
    <button type="button" class="cotk" data-ca="${esc(x.call_token)}"><span class="tk">${x.token_logo ? `<img src="${esc(x.token_logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.token_symbol)}</span>`}<span><b>${esc(x.token_symbol || short(x.call_token))}</b><small>${esc(x.launchpad_platform || '')}${x.token_creation_timestamp ? ' · token ' + age(x.token_creation_timestamp * 1000) + ' tuổi' : ''}</small></span></span>
      <span class="comc"><small>Lúc gọi${x.est ? ' (ước)' : x.early ? ' (trước DEX)' : ''}</small><b>${x.call_mc == null ? '<span class="mute">đang tính</span>' : usd(x.call_mc)}</b></span><span class="comc"><small>Hiện tại</small><b>${usd(x.token_market_cap)}</b></span></button>
    <footer>${x.peak_x ? `<span>Đỉnh sau khi gọi <b>x${x.peak_x >= 10 ? x.peak_x.toFixed(0) : x.peak_x.toFixed(1)}</b></span>` : ''}${xHoldTxt(x)}${x.mentions > 1 ? `<span>Nhắc lại ${x.mentions} lần</span>` : ''}${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">Bài gốc trên X</a>` : ''}<button type="button" class="btn" data-ca="${esc(x.call_token)}">Soi CA</button></footer>
  </article>`;
}

function renderCallout() {
  const pro = PLAN.isPro(), L = CO.list;
  // token được gọi nhiều nhất và người gọi nổi bật, gộp từ các call out đã tải
  const tk = {}, cl = {};
  for (const x of L) {
    const t = tk[x.call_token] = tk[x.call_token] || { ca: x.call_token, sym: x.token_symbol, logo: x.token_logo, n: 0, callers: new Set(), mult: [], mc: x.token_market_cap };
    t.n++; t.callers.add(x.call_wallet); t.mult.push(+x.multiplier || 0);
    const c = cl[x.call_wallet] = cl[x.call_wallet] || { w: x.call_wallet, name: x.display_name || x.twitter_name || x.username || short(x.call_wallet), img: x.profile_image_url || x.wallet_avatar, kol: x.is_kol, n: 0, mult: [], hold: 0 };
    c.n++; c.mult.push(+x.multiplier || 0); c.hold += +x.current_holding_usd || 0;
  }
  const avg = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
  const hot = Object.values(tk).sort((a, b) => b.callers.size - a.callers.size || b.n - a.n).slice(0, 8);
  const top = Object.values(cl).filter(c => c.n >= 2).sort((a, b) => avg(b.mult) - avg(a.mult)).slice(0, 8);
  $('#coHot').innerHTML = hot.length ? hot.map(t => `<button type="button" data-ca="${esc(t.ca)}"><span class="tk">${t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(t.sym)}</span>`}<b>${esc(t.sym)}</b></span><small><b>${t.callers.size}</b> người gọi</small>${coMult(Math.max(...t.mult))}</button>`).join('') : '<p class="mute small">Chưa có dữ liệu.</p>';
  const topArr = top.map((c, i) => `<button type="button" class="coby" data-w="${esc(c.w)}"><span class="rank">${i + 1}</span><span><b>${esc(c.name)}</b>${c.kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>${c.n} lần gọi gần đây${c.hold >= 1 ? ` · còn cầm ${usd(c.hold)}` : ''}</small></span>${coMult(avg(c.mult))}</button>`);
  $('#coTop').innerHTML = top.length ? (pro ? topArr.join('') : topArr.slice(0, 3).join('') + (top.length > 3 ? lockBox(top.slice(3, 6).map(c => `<div class="kolrow"><b>${esc(c.name)}</b><span>x?</span></div>`).join(''), `Còn ${top.length - 3} người gọi nổi bật`, 'Bấm vào từng người để xem tỷ lệ x2 và kèo tốt nhất 30 ngày') : '')) : '<p class="mute small">Cần thêm dữ liệu.</p>';
  const items = L.map(coItem);
  $('#coFeed').innerHTML = !L.length ? (CO.busy ? '<p class="load">Đang tải call out</p>' : '<p class="mute">Chưa có call out nào.</p>')
    : (pro ? items.join('') : items.slice(0, CO_FREE).join('') + (items.length > CO_FREE ? lockBox(items.slice(CO_FREE, CO_FREE + 2).join(''), `Còn ${items.length - CO_FREE} call out nữa`, 'Xem toàn bộ luồng call out, lọc theo KOL và người gọi còn cầm hàng') : ''))
      + (pro && CO.next ? '<button type="button" class="btn" id="coMore" style="justify-self:center">Tải thêm</button>' : '');
  const m = $('#coMore'); if (m) m.onclick = () => loadCallout(true);
  if (CO.from === 'x' && XC.data) renderXBoard();
  else if (CO.lb?.length && CO.from === 'pump') renderPfBoard(); else { const h = $('#coTopH'); if (h) h.textContent = 'Người gọi đang thắng'; }
  if (XC.openH && $('#dlgCo').open && CO.from === 'x') openXCaller(XC.openH);
}

/* call out của một token trên Pump.fun (dùng trong báo cáo token) */
async function loadPfCoin(R, draw) {
  if (PF.on === null) await pfInit();
  if (!PF.on) return;
  try { const d = await pfGet({ p: 'coin', mint: R.ca, limit: 30 }); R.pfc = await pfEnrich((d?.callouts || d?.items || (Array.isArray(d) ? d : [])).map(pfNorm).filter(Boolean)); }
  catch (e) { R.pfc = null; }
  draw();
}
function pfCoinBlock(R) {
  if (!R.pfc) return '';
  const L = R.pfc.slice().sort((a, b) => b.create_time - a.create_time), pro = PLAN.isPro();
  if (!L.length) return '<h4 class="xh">Call out trên Pump.fun</h4><p class="mute small">Chưa ai call token này trên Pump.fun.</p>';
  const row = x => `<div class="kolrow"><b>${esc(x.display_name || short(x.call_wallet))}</b><span>${coMult(x.multiplier)}</span><small>${x.create_time ? age(x.create_time) + ' trước · ' : ''}gọi ở ${usd(x.call_mc)}${x.call_thesis.source_content ? ' · ' + esc(x.call_thesis.source_content.slice(0, 140)) : ''}</small></div>`;
  return `<h4 class="xh">Call out trên Pump.fun <span class="pill">${L.length} lần gọi</span></h4><div class="kl">${L.slice(0, 3).map(row).join('')}${L.length > 3 ? (pro ? L.slice(3, 12).map(row).join('') : lockBox(L.slice(3, 5).map(row).join(''), `Còn ${L.length - 3} call out`, 'Ai đã gọi token này, gọi ở vốn hoá nào, đã x bao nhiêu')) : ''}</div>`;
}
/* bảng xếp hạng người gọi 7 ngày của Pump.fun */
async function loadPfBoard() {
  if (Date.now() - CO.lbAt < 3e5) return;
  CO.lbAt = Date.now();
  try { const d = await pfGet({ p: 'lb', period: '1w', limit: 30 }); CO.lb = d?.entries || []; renderCallout(); } catch (e) {}
}
function renderPfBoard() {
  const pro = PLAN.isPro();
  const arr = CO.lb.map(r => `<button type="button" class="coby" data-w="${esc(r.walletAddress || r.userId)}" data-src="pump"><span class="rank">${r.rank}</span>${r.profileImageUrl ? `<img src="${esc(r.profileImageUrl)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}<span><b>${esc(r.username || short(r.walletAddress || ''))}</b><small>${num(+r.totalCallouts || 0, 0)} call 7 ngày · ${pc(+r.twoXPercent > 1 ? +r.twoXPercent / 100 : +r.twoXPercent || 0)} đạt x2</small></span>${coMult(r.averageMultiple)}</button>`);
  $('#coTop').innerHTML = (pro ? arr.slice(0, 15).join('') : arr.slice(0, 3).join('') + (arr.length > 3 ? lockBox(arr.slice(3, 6).join(''), `Còn ${arr.length - 3} người gọi trong bảng xếp hạng Pump.fun`, 'Bảng 7 ngày theo điểm Pump.fun, tỷ lệ x2, hệ số trung bình') : ''));
  const h = $('#coTopH'); if (h) h.textContent = 'Bảng xếp hạng Pump.fun 7 ngày';
}
/* hồ sơ người gọi trên Pump.fun */
async function openPfCaller(w) {
  const dl = $('#dlgCo'); $('#coRec').innerHTML = '<p class="load">Đang đọc hồ sơ trên Pump.fun</p>'; if (!dl.open) dl.showModal();
  try {
    const [st, ls] = await Promise.all([pfGet({ p: 'stats', addr: w }).catch(() => null), pfGet({ p: 'list', addr: w, limit: 30 }).catch(() => null)]);
    const rows = (ls?.callouts || ls?.items || (Array.isArray(ls) ? ls : [])).map(pfNorm).filter(Boolean);
    await pfEnrich(rows);
    const lb = (CO.lb || []).find(r => r.walletAddress === w || r.userId === w) || {};
    const win = (k, t) => { const s = st?.[k]; return s ? `<div><small>${t}</small><b>${num(+s.totalCallouts || +s.calloutsCreated || 0, 0)} call</b><span>${num(+s.tailUniqueBuyers || +s.tailBuyers || 0, 0)} người mua theo · ${usd(+s.tailVolumeUsd || 0)} volume theo</span></div>` : ''; };
    const pro = PLAN.isPro();
    const tr = rows.map(x => `<tr data-ca="${esc(x.call_token)}"><td><b>${esc(x.token_symbol || short(x.call_token))}</b><br><small class="mute">${x.create_time ? age(x.create_time) + ' trước' : ''}</small></td><td class="r">${usd(x.call_mc)}</td><td class="r">${usd(coNowMc(x))}</td><td class="r">${coMult(x.multiplier)}</td><td class="r">${+x.tail ? num(+x.tail, 0) : '–'}</td></tr>`);
    $('#coRec').innerHTML = `<h3>${esc(lb.username || short(w))} <span class="cls" style="--c:var(--grn)">Pump.fun</span></h3>
      <div class="addr"><button type="button" data-copy="${esc(w)}">${esc(short(w))}</button>${ADDR_RE.test(w) ? `<button type="button" class="pill" data-wallet="${esc(w)}">Soi ví này</button>` : ''}<a class="pill" href="https://pump.fun/profile/${esc(w)}" target="_blank" rel="noopener">Pump.fun</a></div>
      ${lb.rank ? `<p class="small">Hạng <b>${lb.rank}</b> tuần này · TB ${coMult(lb.averageMultiple)} · trung vị ${coMult(lb.medianMultiple)} · ${pc(+lb.twoXPercent > 1 ? +lb.twoXPercent / 100 : +lb.twoXPercent || 0)} call đạt x2</p>` : ''}
      <div class="cosum">${win('weekly', '7 ngày')}${win('monthly', '30 ngày')}</div>
      ${tr.length ? `<div class="tscroll"><table class="dtb"><thead><tr><th>Token</th><th class="r">Vốn hoá lúc gọi</th><th class="r">Hiện tại</th><th class="r">Từ lúc gọi</th><th class="r">Người mua theo</th></tr></thead><tbody>${(pro ? tr : tr.slice(0, 5)).join('')}${!pro && tr.length > 5 ? `<tr class="lockcta"><td colspan="5"><b>🔒 Còn ${tr.length - 5} call nữa</b><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Mở Premium</button></td></tr>` : ''}</tbody></table></div>` : '<p class="mute small">Chưa đọc được danh sách call của người này.</p>'}`;
  } catch (e) { $('#coRec').innerHTML = `<div class="empty">Chưa đọc được hồ sơ: ${esc(e.message)}</div>`; }
}
const ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/* hồ sơ người gọi: 7 và 30 ngày */
async function openCaller(w) {
  if (w.startsWith('x:')) return openXCaller(w.slice(2));
  XC.openH = null;
  if (CO.from === 'pump' && PF.on) return openPfCaller(w);
  const dl = $('#dlgCo'); $('#coRec').innerHTML = '<p class="load">Đang đọc lịch sử call out</p>'; dl.showModal();
  try {
    const d = CO.rec[w] || (CO.rec[w] = await gm('/v1/callout/get_record', {}, 0, { chain: CO.chain, call_wallet: w, limit: 50 }));
    const R = d?.call_out_records || [], S = d?.summary || {};
    const x0 = R[0] || CO.list.find(x => x.call_wallet === w) || {};
    const name = x0.display_name || x0.twitter_name || x0.username || short(w);
    const card = (k, t) => { const s = S[k]; return s ? `<div><small>${t}</small><b>${num(+s.total_calls || 0, 0)} lần gọi</b><span>TB ${coMult(s.avg_multiplier)} · tốt nhất ${coMult(s.best_multiplier)} · ${num(+s.hit_2x_count || 0, 0)} kèo x2${+s.total_calls ? ` (${pc((+s.hit_2x_count || 0) / +s.total_calls)})` : ''}</span></div>` : `<div><small>${t}</small><b class="mute">Chưa gọi</b></div>`; };
    const rows = R.map(x => `<tr data-ca="${esc(x.call_token)}"><td><b>${esc(x.token_symbol || short(x.call_token))}</b><br><small class="mute">${age(+x.create_time)} trước</small></td><td class="r">${usd(x.call_mc)}</td><td class="r">${usd(coNowMc(x))}</td><td class="r">${coMult(x.multiplier)}</td><td class="r">${+x.current_holding_usd >= 1 ? usd(x.current_holding_usd) : '<span class="mute">không cầm</span>'}</td></tr>`);
    const pro = PLAN.isPro();
    $('#coRec').innerHTML = `<h3>${esc(name)} ${x0.is_kol ? '<span class="cls" style="--c:var(--pink)">KOL</span>' : ''}</h3>
      <div class="addr"><button type="button" data-copy="${esc(w)}">${esc(short(w))}</button><button type="button" class="pill" data-wallet="${esc(w)}">Soi ví này</button>${x0.twitter_username ? `<a class="pill" href="https://x.com/${esc(x0.twitter_username)}" target="_blank" rel="noopener">X</a>` : ''}</div>
      <div class="cosum">${card('7d', '7 ngày')}${card('30d', '30 ngày')}</div>
      <div class="tscroll"><table class="dtb"><thead><tr><th>Token</th><th class="r">Vốn hoá lúc gọi</th><th class="r">Hiện tại</th><th class="r">Từ lúc gọi</th><th class="r">Còn cầm</th></tr></thead><tbody>${(pro ? rows : rows.slice(0, 5)).join('')}${!pro && rows.length > 5 ? `<tr class="lockcta"><td colspan="5"><b>🔒 Còn ${rows.length - 5} kèo nữa</b><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Mở Premium</button></td></tr>` : ''}</tbody></table></div>`;
  } catch (e) { $('#coRec').innerHTML = `<div class="empty">Chưa đọc được lịch sử người gọi này: ${esc(e.message)}</div>`; }
}

$('#coTabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  if (b.dataset.v !== 'all' && !PLAN.isPro()) return openUpgrade('Lọc call out theo KOL và theo người gọi còn cầm hàng là tính năng Premium.');
  CO.tab = b.dataset.v; setSeg('#coTabs', CO.tab); CO.list = []; renderCallout(); loadCallout();
});
$('#coSrc').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (!b) return; CO.src = b.dataset.v; setSeg('#coSrc', CO.src); CO.list = []; renderCallout(); loadCallout(); });
$('#coChain').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (!b) return; CO.chain = b.dataset.v; setSeg('#coChain', CO.chain); CO.list = []; renderCallout(); loadCallout(); });
['#coFeed', '#coHot', '#coTop', '#coRec'].forEach(sel => $(sel).addEventListener('click', e => {
  if (e.target.closest('a,[data-upgrade],[data-copy]')) return;
  const w = e.target.closest('[data-wallet]'); if (w) { $('#dlgCo').close(); return check(w.dataset.wallet); }
  const c = e.target.closest('.coby[data-w]'); if (c) return openCaller(c.dataset.w);
  const t = e.target.closest('[data-ca]'); if (t) { if ($('#dlgCo').open) $('#dlgCo').close(); check(t.dataset.ca); }
}));
// tải khi người dùng cuộn tới, làm mới mỗi phút khi đang xem
new IntersectionObserver(es => { CO.vis = es[0].isIntersecting; if (CO.vis && Date.now() - CO.at > 60000) loadCallout(); }, { rootMargin: '200px' }).observe($('#callout'));
setInterval(() => { if (CO.vis && !document.hidden && Date.now() - CO.at > 60000) loadCallout(); }, 15000);
