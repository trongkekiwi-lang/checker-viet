/* soi. wallet — dán một ví bất kỳ: lãi lỗ, tỷ lệ thắng, phong cách, số lần dính rug, token đang cầm có nguy cơ không.
 * Số liệu: GMGN wallet_stats (30 ngày, 7 ngày), wallet_activity (các lệnh gần nhất), wallet_token_balance (số dư thật),
 * DexScreener (giá, thanh khoản hiện tại của từng token). */
const RW = { cur: null };

/* ví hay token? token Solana là tài khoản mint; ví là tài khoản hệ thống (hoặc chưa tồn tại) */
async function solKind(a) {
  try {
    const r = await J('https://solana-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [a, { encoding: 'jsonParsed', dataSlice: undefined }] }) }, 8000);
    const v = r.result?.value;
    if (!v) return 'wallet';
    if (v.data?.parsed?.type === 'mint') return 'token';
    return v.owner === '11111111111111111111111111111111' ? 'wallet' : 'other';
  } catch (e) { return 'unknown'; }
}

async function checkWallet(addr, my) {
  const W = { addr, my, chain: 'solana' };
  RW.cur = W; RS.cur = null;
  const draw = () => { if (my === scanId) renderWallet(W); };
  draw();
  const g = 'sol';
  const step = (k, pr) => pr.then(v => { W[k] = v; }, e => { W[k] = null; W[k + 'Err'] = e.message; }).then(draw);
  await Promise.all([
    step('s30', gm('/v1/user/wallet_stats', { chain: g, wallet_address: addr, period: '30d' }).then(d => Array.isArray(d) ? d[0] : d)),
    step('s7', gm('/v1/user/wallet_stats', { chain: g, wallet_address: addr, period: '7d' }).then(d => Array.isArray(d) ? d[0] : d)),
  ]);
  if (my !== scanId) return;
  // các lệnh gần nhất: tối đa 5 trang
  W.acts = []; let cursor = '';
  for (let i = 0; i < 5 && my === scanId; i++) {
    try {
      const d = await gm('/v1/user/wallet_activity', { chain: g, wallet_address: addr, limit: 100, ...(cursor ? { cursor } : {}) });
      W.acts.push(...(d?.activities || [])); cursor = d?.next || '';
      W.actStep = `Đã đọc ${W.acts.length} giao dịch gần nhất`; draw();
      if (!cursor || !(d?.activities || []).length) break;
    } catch (e) { W.actErr = e.message; break; }
  }
  if (my !== scanId) return;
  W.pos = positions(W.acts);
  // giá và thanh khoản hiện tại
  try { W.ds = await dsTokens('solana', W.pos.map(p => p.ca).slice(0, 90)); } catch (e) { W.ds = {}; }
  W.actStep = ''; analyzeWallet(W); draw();
  // số dư thật cho các vị thế còn cầm lớn nhất
  const open = W.pos.filter(p => p.leftQty > 0).sort((a, b) => b.leftUsd - a.leftUsd).slice(0, 8);
  for (const p of open) {
    if (my !== scanId || gmBanned()) break;
    try { const d = await gm('/v1/user/wallet_token_balance', { chain: g, wallet_address: addr, token_address: p.ca }, 1); const b = d?.balances?.[0]; if (b) { p.realQty = +b.balance; p.verified = true; } } catch (e) {}
  }
  if (my !== scanId) return;
  analyzeWallet(W); W.done = true; draw();
}

/* gộp lệnh theo token */
function positions(acts) {
  const by = {};
  for (const a of acts) {
    const ca = a.token?.address; if (!ca || !/^(buy|sell|transfer_in|transfer_out|transfer)$/.test(a.event_type)) continue;
    const p = by[ca] = by[ca] || { ca, sym: a.token.symbol, logo: a.token.logo, buyQty: 0, buyUsd: 0, sellQty: 0, sellUsd: 0, inQty: 0, outQty: 0, first: a.timestamp, last: a.timestamp, nb: 0, ns: 0, pad: a.launchpad_platform || '' };
    const q = +a.token_amount || 0, u = +a.cost_usd || 0;
    if (a.event_type === 'buy') { p.buyQty += q; p.buyUsd += u; p.nb++; }
    else if (a.event_type === 'sell') { p.sellQty += q; p.sellUsd += u; p.ns++; }
    else if (a.event_type === 'transfer_in') p.inQty += q;
    else if (a.event_type === 'transfer_out') p.outQty += q;
    p.first = Math.min(p.first, a.timestamp); p.last = Math.max(p.last, a.timestamp);
  }
  return Object.values(by).filter(p => p.buyUsd > 0 || p.sellUsd > 0);
}

function analyzeWallet(W) {
  const ds = W.ds || {};
  for (const p of W.pos || []) {
    const pr = ds[p.ca.toLowerCase()];
    p.price = pr ? +pr.priceUsd || 0 : 0; p.liq = pr?.liquidity?.usd ?? null; p.mc = pr?.marketCap || pr?.fdv || null; p.chg24 = pr?.priceChange?.h24 ?? null; p.pairAge = pr?.pairCreatedAt || null;
    p.avgBuy = p.buyQty ? p.buyUsd / p.buyQty : 0;
    const known = Math.max(0, p.buyQty + p.inQty - p.sellQty - p.outQty);
    const left = p.realQty != null ? p.realQty : known;
    p.leftQty = left < p.buyQty * 0.005 ? 0 : left;
    p.leftUsd = p.leftQty * p.price;
    // ví còn token từ trước khoảng lệnh đọc được: chỉ tính lãi lỗ trên phần có giá vốn
    p.partial = p.realQty != null && p.realQty > known * 1.05 + 1;
    const pnlQty = p.partial ? Math.max(0, p.buyQty - p.sellQty) : p.leftQty;
    const costLeft = p.buyQty ? p.buyUsd * Math.min(1, pnlQty / p.buyQty) : 0;
    p.realized = p.sellUsd - (p.buyQty ? p.buyUsd * Math.min(1, p.sellQty / p.buyQty) : 0);
    p.unreal = pnlQty * p.price - costLeft;
    p.pnl = p.realized + p.unreal;
    const dead = !pr || (p.liq != null && p.liq < 1000) || (p.avgBuy && p.price && p.price <= p.avgBuy * 0.1);
    p.dead = dead;
    p.rugged = dead && p.buyUsd >= 20 && p.sellQty < p.buyQty * 0.7;      // dính: token chết mà ví chưa thoát được 70%
    p.escaped = dead && p.buyUsd >= 20 && p.sellQty >= p.buyQty * 0.7;     // thoát kịp
    // nguy cơ của token đang cầm
    const risk = [];
    if (!pr) risk.push('Không còn pool giao dịch');
    else {
      if (p.liq != null && p.liq < 5000) risk.push(`Thanh khoản chỉ ${usd(p.liq)}`);
      if (p.chg24 != null && p.chg24 <= -50) risk.push(`Giảm ${Math.round(-p.chg24)}% trong 24 giờ`);
      if (p.pairAge && Date.now() - p.pairAge < 864e5) risk.push('Pool mới dưới 1 ngày');
      if (p.leftUsd && p.liq && p.leftUsd > p.liq * 0.2) risk.push('Ví cầm nhiều so với thanh khoản, khó bán hết');
    }
    p.risk = risk;
  }
  const P = W.pos || [];
  const s = W.s30 || {}, ps = s.pnl_stat || {}, c = s.common || {};
  W.sum = {
    traded: P.length, rugged: P.filter(p => p.rugged), escaped: P.filter(p => p.escaped).length,
    lostRug: P.filter(p => p.rugged).reduce((t, p) => t + Math.max(0, -p.pnl), 0),
    open: P.filter(p => p.leftQty > 0 && p.price > 0).sort((a, b) => b.leftUsd - a.leftUsd),
    risky: P.filter(p => p.leftQty > 0 && p.risk.length && p.leftUsd >= 1),
    span: P.length ? [Math.min(...P.map(p => p.first)), Math.max(...P.map(p => p.last))] : null,
  };
  // chân dung ví
  const tags = c.tags || [], hold = +ps.avg_holding_period || 0, trades = (+s.buy || 0) + (+s.sell || 0);
  const made = +c.created_token_count || 0;
  let kind = 'Trader';
  if (made >= 5) kind = `Dev tạo token hàng loạt (${made} token)`;
  else if (tags.includes('kol') || tags.includes('renowned') || c.twitter_username) kind = 'KOL';
  else if (tags.some(t => /sniper/.test(t)) || (hold && hold < 120 && trades > 300)) kind = 'Bot / sniper (giữ lệnh rất ngắn)';
  else if (tags.some(t => /smart/.test(t))) kind = 'Smart money';
  else if (trades > 3000) kind = 'Trader tần suất cao';
  W.kind = kind;
}

/* ---------- vẽ ---------- */
function renderWallet(W) {
  const s = W.s30, s7 = W.s7, ps = s?.pnl_stat || {}, c = s?.common || {}, pro = PLAN.isPro();
  const head = `<div class="vcard wcard"><div class="vtok"><span class="ph">${c.avatar ? '' : '👛'}</span><div><h2>${c.twitter_username ? '@' + esc(c.twitter_username) : 'Ví ' + esc(short(W.addr))}<small>${esc(W.kind || '')}</small></h2>
    <div class="addr"><span class="ch solana">Solana</span><button type="button" data-copy="${esc(W.addr)}">${esc(short(W.addr))}</button><a class="pill" href="https://gmgn.ai/sol/address/${esc(W.addr)}" target="_blank" rel="noopener">GMGN</a><a class="pill" href="https://solscan.io/account/${esc(W.addr)}" target="_blank" rel="noopener">Solscan</a></div></div></div>`;
  if (W.s30 === undefined) { $('#repIn').innerHTML = head + '<p class="load">Đang đọc ví từ GMGN</p></div>'; return; }
  if (!s) { $('#repIn').innerHTML = head + `<div class="empty">Chưa đọc được ví này${W.s30Err ? ': ' + esc(W.s30Err) : ''}. ${gmBanned() ? 'GMGN đang giới hạn key, thử lại sau 1 phút.' : ''}</div></div>`; return; }
  const r30 = +s.realized_profit || 0, r7 = s7 ? +s7.realized_profit || 0 : null, wr = ps.winrate != null ? +ps.winrate : null;
  const sum = W.sum;
  const buckets = [['Lỗ trên 50%', ps.pnl_lt_nd5_num, 'var(--red)'], ['Lỗ dưới 50%', ps.pnl_nd5_0x_num, '#ff9a8a'], ['Lãi dưới 2x', ps.pnl_0x_2x_num, '#9fd3ff'], ['Lãi 2x–5x', ps.pnl_2x_5x_num, 'var(--grn)'], ['Lãi trên 5x', ps.pnl_gt_5x_num, 'var(--yel)']];
  const bt = buckets.reduce((t, b) => t + (+b[1] || 0), 0) || 1;
  const posRow = p => `<tr data-ca="${esc(p.ca)}"><td><div class="tk">${p.logo ? `<img src="${esc(p.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(p.sym)}</span>`}<div><b>${esc(p.sym)}</b><small>${age(p.first * 1000)} trước</small></div></div></td>
    <td class="r">${usd(p.buyUsd)}</td><td class="r">${usd(p.sellUsd)}</td><td class="r">${p.leftQty ? usd(p.leftUsd) + (p.verified ? '' : ' <small class="mute">ước tính</small>') : '<span class="mute">đã thoát</span>'}</td>
    <td class="r"><b class="${p.pnl >= 0 ? 'up' : 'dn'}">${p.pnl >= 0 ? '+' : ''}${usd(p.pnl)}</b>${p.partial ? '<br><small class="mute">chỉ phần mua gần đây</small>' : ''}</td>
    <td>${p.rugged ? '<span class="cls" style="--c:var(--red)">Dính rug</span>' : p.escaped ? '<span class="cls" style="--c:var(--grn)">Thoát kịp</span>' : p.dead ? '<span class="cls" style="--c:var(--mute)">Token chết</span>' : p.risk.length ? `<span class="cls" style="--c:var(--yel)">${esc(p.risk[0])}</span>` : ''}</td></tr>`;
  const P = (W.pos || []).slice().sort((a, b) => b.last - a.last);
  const FREE = 5;
  const histTable = W.pos ? `<div class="tscroll"><table class="hwt"><thead><tr><th>Token</th><th class="r">Mua</th><th class="r">Bán</th><th class="r">Còn cầm</th><th class="r">Lãi lỗ</th><th>Kết cục</th></tr></thead><tbody>${(pro ? P.slice(0, 60) : P.slice(0, FREE)).map(posRow).join('')}${!pro && P.length > FREE ? `<tr class="lockcta"><td colspan="6"><b>🔒 Còn ${P.length - FREE} token ví này đã chơi</b><br><small class="mute">Từng lệnh: mua bao nhiêu, bán bao nhiêu, lãi lỗ, dính rug hay thoát kịp</small><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Mở Premium</button></td></tr>` : ''}</tbody></table></div>` : `<p class="load">${esc(W.actStep || 'Đang đọc các lệnh gần nhất')}</p>`;
  const open = sum?.open || [];
  const openRows = open.slice(0, pro ? 20 : 3).map(p => `<div class="kolrow" data-ca="${esc(p.ca)}"><b><button type="button" class="linkb" data-ca="${esc(p.ca)}">${esc(p.sym)}</button></b><span>${usd(p.leftUsd)}</span><small>${p.risk.length ? `<span class="dn">${esc(p.risk.join(' · '))}</span>` : 'Chưa thấy dấu hiệu nguy hiểm từ giá và thanh khoản'}${p.verified ? '' : ' · số dư ước tính'}</small></div>`).join('');
  $('#repIn').innerHTML = `${head}
    <div class="vstats wst">
      <div><small>Lãi đã chốt 30 ngày</small><b class="${r30 >= 0 ? 'up' : 'dn'}">${r30 >= 0 ? '+' : ''}${usd(r30)}</b></div>
      <div><small>7 ngày</small><b class="${(r7 || 0) >= 0 ? 'up' : 'dn'}">${r7 == null ? '–' : (r7 >= 0 ? '+' : '') + usd(r7)}</b></div>
      <div><small>Tỷ lệ thắng</small><b>${wr != null ? pc(wr) : '–'}</b></div>
      <div><small>Token đã chơi 30 ngày</small><b>${num(+ps.token_num || 0, 0)}</b></div>
      <div><small>Lệnh mua / bán</small><b>${num(+s.buy || 0, 0)} / ${num(+s.sell || 0, 0)}</b></div>
      <div><small>Giữ lệnh trung bình</small><b>${ps.avg_holding_period ? dur(+ps.avg_holding_period) : '–'}</b></div>
      <div><small>Số dư</small><b>${num(+s.native_balance || 0, 2)} SOL</b></div>
      <div><small>Tuổi ví</small><b>${c.created_at ? dur(Date.now() / 1000 - c.created_at) : '–'}</b></div>
    </div>
    <p class="small">${c.fund_from || c.fund_from_address ? `Nguồn tiền đầu tiên: <b>${esc(c.fund_from || short(c.fund_from_address))}</b>${c.fund_amount ? ` (${num(+c.fund_amount, 2)} SOL)` : ''}. ` : ''}${+c.created_token_count ? `<b class="dn">Ví này đã tạo ${c.created_token_count} token.</b> ` : ''}${(c.tags || []).length ? 'Nhãn GMGN: ' + c.tags.map(esc).join(', ') + '.' : ''}</p>
  </div>
  <div class="rgrid">
    <div class="card wide2"><h3><span class="dot" style="background:var(--yel)"></span>Kết quả 30 ngày</h3>
      <div class="cbar">${buckets.map(b => `<i style="width:${(+b[1] || 0) / bt * 100}%;background:${b[2]}" title="${b[0]} ${+b[1] || 0}"></i>`).join('')}</div>
      <div class="clg">${buckets.map(b => `<span><i style="background:${b[2]}"></i>${b[0]} <b>${+b[1] || 0}</b></span>`).join('')}</div>
      <p class="small">${+ps.pnl_lt_nd5_num ? `<b>${ps.pnl_lt_nd5_num}</b> token lỗ hơn 50% trong 30 ngày (thường là dính rug hoặc mua đỉnh). ` : ''}${sum ? `Trong ${sum.traded} token của các lệnh gần nhất: <b class="dn">${sum.rugged.length} lần dính rug</b>${sum.lostRug ? ` (mất khoảng ${usd(sum.lostRug)})` : ''}, ${sum.escaped} lần thoát kịp trước khi token chết.` : ''}</p>
    </div>
    <div class="card"><h3><span class="dot" style="background:var(--red)"></span>Token đang cầm</h3>
      ${!sum ? '<p class="load">Đang tính</p>' : open.length ? `${sum.risky.length ? `<p class="small"><b class="dn">${sum.risky.length}</b> token đang cầm có dấu hiệu nguy hiểm.</p>` : ''}${openRows}${!pro && open.length > 3 ? lockBox('<div class="kolrow"><b>…</b><span>…</span></div>'.repeat(Math.min(3, open.length - 3)), `Còn ${open.length - 3} token đang cầm`, 'Giá trị và nguy cơ từng token') : ''}` : '<p class="mute small">Không thấy token nào còn cầm trong các lệnh gần nhất.</p>'}
    </div>
    <div class="card full"><h3><span class="dot" style="background:var(--blue)"></span>Lịch sử giao dịch gần nhất <span class="mute small" style="font-weight:600">${sum?.span ? `${(W.acts || []).length} lệnh, từ ${age(sum.span[0] * 1000)} trước` : ''}</span></h3>
      ${histTable}
      <p class="note">Lãi lỗ từng token tính từ các lệnh đọc được (tối đa 500 lệnh gần nhất) và giá DexScreener hiện tại. "Dính rug" là token đã chết (mất pool, thanh khoản dưới $1K hoặc giá còn dưới 10% giá mua) mà ví chưa bán được 70%.</p>
    </div>
  </div>`;
}
