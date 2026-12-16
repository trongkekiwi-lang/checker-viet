/* soi. callout — luồng "call out": ví công khai gọi một token, hệ thống chụp lại giá và vốn hoá lúc gọi
 * rồi theo dõi token đã x bao nhiêu từ đó.
 * Nguồn chính: API chính thức của Pump.fun (api.pump.fun/v1, qua /api/pumpfun, cần PUMPFUN_API_KEY trên Vercel).
 * Dự phòng và bộ lọc KOL / còn cầm hàng: GMGN Call-out. */
const CO = { chain: 'sol', tab: 'all', src: 'auto', list: [], next: '', busy: false, at: 0, rec: {}, lb: null, lbAt: 0 };
const PF = { on: null };
const pick = (o, ks) => { for (const k of ks) { const v = k.split('.').reduce((a, b) => a == null ? a : a[b], o); if (v != null && v !== '') return v; } return undefined; };
const toMs = v => { v = +v; return !v ? 0 : v < 1e12 ? v * 1000 : v; };
async function pfGet(qs) { const r = await J('/api/pumpfun?' + new URLSearchParams(qs), {}, 15000); if (!r.ok) throw new Error(r.configured === false ? 'Chưa cài key Pump.fun' : (r.error || 'Pump.fun lỗi ' + (r.status || ''))); return r.data; }
async function pfInit() {
  if (!/^https?:$/.test(location.protocol)) { PF.on = false; return; }
  try { const r = await J('/api/pumpfun?p=ping', {}, 6000); PF.on = !!r.configured; } catch (e) { PF.on = false; }
  $('#coSrc').hidden = !PF.on;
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
    $('#coTxt').textContent = `${CO.list.length} call out mới nhất (GMGN${CO.pfErr ? ', Pump.fun đang lỗi' : ''}) · ${new Date().toLocaleTimeString('vi-VN')}`;
  } catch (e) { $('#coTxt').textContent = gmBanned() ? 'GMGN đang giới hạn key, thử lại sau 1 phút' : 'Chưa tải được call out: ' + e.message; }
  CO.busy = false;
  renderCallout();
}

function coItem(x) {
  const name = x.display_name || x.twitter_name || x.username || short(x.call_wallet);
  const txt = x.call_thesis?.source_content || '';
  const hold = +x.current_holding_usd || 0, pnl = +x.current_pnl_usd || 0;
  return `<article class="co">
    <header><button type="button" class="coby" data-w="${esc(x.call_wallet)}">${x.profile_image_url || x.wallet_avatar ? `<img src="${esc(x.profile_image_url || x.wallet_avatar)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph2',textContent:'${initials(name)}'}))">` : `<span class="ph2">${initials(name)}</span>`}<span><b>${esc(name)}</b>${x.is_kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>${x.twitter_username ? '@' + esc(x.twitter_username) + ' · ' : ''}${x.caller_follower_count != null ? num(+x.caller_follower_count || 0, 0) + ' follow · ' : ''}${x.create_time ? age(+x.create_time) + ' trước' : ''}${x.source === 'pump' ? ' · Pump.fun' : ''}</small></span></button>${coMult(x.multiplier)}</header>
    ${txt ? `<p class="cotx">${esc(txt.length > 280 ? txt.slice(0, 280) + '…' : txt)}</p>` : ''}
    <button type="button" class="cotk" data-ca="${esc(x.call_token)}"><span class="tk">${x.token_logo ? `<img src="${esc(x.token_logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.token_symbol)}</span>`}<span><b>${esc(x.token_symbol || short(x.call_token))}</b><small>${esc(x.launchpad_platform || '')}${x.token_creation_timestamp ? ' · token ' + age(x.token_creation_timestamp * 1000) + ' tuổi' : ''}</small></span></span>
      <span class="comc"><small>Lúc gọi</small><b>${usd(x.call_mc)}</b></span><span class="comc"><small>Hiện tại</small><b>${usd(coNowMc(x))}</b></span></button>
    <footer>${x.source === 'pump' ? `${+x.tail ? `<span><b>${num(+x.tail, 0)}</b> người mua theo${+x.tailUsd ? ` (${usd(x.tailUsd)})` : ''}</span>` : ''}<a href="https://pump.fun/coin/${esc(x.call_token)}" target="_blank" rel="noopener">Xem trên Pump.fun</a>` : hold >= 1 ? `<span>Người gọi còn cầm <b>${usd(hold)}</b>${pnl ? ` (<span class="${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${usd(pnl)}</span>)` : ''}</span>` : '<span class="mute">Người gọi không cầm token này</span>'}${+x.callback_count ? `<span>${x.callback_count} người gọi theo</span>` : ''}${x.is_safe === 'risk' ? '<span class="dn">Token có rủi ro bảo mật</span>' : ''}<button type="button" class="btn" data-ca="${esc(x.call_token)}">Soi CA</button></footer>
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
  if (CO.lb?.length && CO.from === 'pump') renderPfBoard(); else { const h = $('#coTopH'); if (h) h.textContent = 'Người gọi đang thắng'; }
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
