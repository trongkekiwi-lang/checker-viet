/* soi. callout — luồng "call out": ví công khai gọi một token, hệ thống chụp lại giá và vốn hoá lúc gọi
 * rồi theo dõi token đã x bao nhiêu từ đó. Nguồn: GMGN Call-out (đọc công khai, gồm cả token Pump.fun). */
const CO = { chain: 'sol', tab: 'all', list: [], next: '', busy: false, at: 0, rec: {} };
const CO_FREE = 12;
// vốn hoá hiện tại suy từ hệ số x của GMGN để khớp với cột 'từ lúc gọi'
const coNowMc = x => +x.call_mc && +x.multiplier ? +x.call_mc * +x.multiplier : +x.token_market_cap;
const coMult = m => { m = +m; if (!isFinite(m) || !m) return '<span class="mute">–</span>'; const c = m >= 2 ? 'var(--yel)' : m >= 1 ? 'var(--grn)' : 'var(--red)'; return `<b class="cmult" style="--c:${c}">${m >= 1 ? 'x' + (m >= 10 ? m.toFixed(0) : m.toFixed(2)) : '-' + Math.round((1 - m) * 100) + '%'}</b>`; };

async function loadCallout(more) {
  if (CO.busy) return; CO.busy = true;
  $('#coTxt').textContent = 'Đang tải call out';
  try {
    const body = { chains: [CO.chain], limit: 50 };
    if (CO.tab === 'kol') body.only_kol = true;
    if (CO.tab === 'hold') body.min_holding_usd = 100;
    if (more && CO.next) body.page_token = CO.next;
    const d = await gm('/v1/callout/global', {}, 1, body);
    const L = d?.list || [];
    CO.list = more ? [...CO.list, ...L.filter(x => !CO.list.some(y => y.ulid === x.ulid))] : L;
    CO.next = d?.next_page_token || '';
    CO.at = Date.now();
    $('#coTxt').textContent = `${CO.list.length} call out mới nhất · ${new Date().toLocaleTimeString('vi-VN')}`;
  } catch (e) { $('#coTxt').textContent = gmBanned() ? 'GMGN đang giới hạn key, thử lại sau 1 phút' : 'Chưa tải được call out: ' + e.message; }
  CO.busy = false;
  renderCallout();
}

function coItem(x) {
  const name = x.display_name || x.twitter_name || x.username || short(x.call_wallet);
  const txt = x.call_thesis?.source_content || '';
  const hold = +x.current_holding_usd || 0, pnl = +x.current_pnl_usd || 0;
  return `<article class="co">
    <header><button type="button" class="coby" data-w="${esc(x.call_wallet)}">${x.profile_image_url || x.wallet_avatar ? `<img src="${esc(x.profile_image_url || x.wallet_avatar)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph2',textContent:'${initials(name)}'}))">` : `<span class="ph2">${initials(name)}</span>`}<span><b>${esc(name)}</b>${x.is_kol ? ' <span class="cls" style="--c:var(--pink)">KOL</span>' : ''}<small>${x.twitter_username ? '@' + esc(x.twitter_username) + ' · ' : ''}${num(+x.caller_follower_count || 0, 0)} follow · ${age(+x.create_time)} trước</small></span></button>${coMult(x.multiplier)}</header>
    ${txt ? `<p class="cotx">${esc(txt.length > 280 ? txt.slice(0, 280) + '…' : txt)}</p>` : ''}
    <button type="button" class="cotk" data-ca="${esc(x.call_token)}"><span class="tk">${x.token_logo ? `<img src="${esc(x.token_logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(x.token_symbol)}</span>`}<span><b>${esc(x.token_symbol || short(x.call_token))}</b><small>${esc(x.launchpad_platform || '')}${x.token_creation_timestamp ? ' · token ' + age(x.token_creation_timestamp * 1000) + ' tuổi' : ''}</small></span></span>
      <span class="comc"><small>Lúc gọi</small><b>${usd(x.call_mc)}</b></span><span class="comc"><small>Hiện tại</small><b>${usd(coNowMc(x))}</b></span></button>
    <footer>${hold >= 1 ? `<span>Người gọi còn cầm <b>${usd(hold)}</b>${pnl ? ` (<span class="${pnl >= 0 ? 'up' : 'dn'}">${pnl >= 0 ? '+' : ''}${usd(pnl)}</span>)` : ''}</span>` : '<span class="mute">Người gọi không cầm token này</span>'}${+x.callback_count ? `<span>${x.callback_count} người gọi theo</span>` : ''}${x.is_safe === 'risk' ? '<span class="dn">Token có rủi ro bảo mật</span>' : ''}<button type="button" class="btn" data-ca="${esc(x.call_token)}">Soi CA</button></footer>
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
}

/* hồ sơ người gọi: 7 và 30 ngày */
async function openCaller(w) {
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
