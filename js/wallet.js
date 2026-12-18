/* Degen Eye wallet — paste any wallet: PnL, winrate, style, how often it got rugged, whether its current bags are at risk.
 * Data: GMGN wallet_stats (30d, 7d), wallet_activity (latest trades), wallet_token_balance (real balances),
 * DexScreener (current price and liquidity per token). */
const RW = { cur: null };

/* wallet or token? a Solana token is a mint account; a wallet is a system account (or not created yet) */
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
  // latest trades: up to 5 pages
  W.acts = []; let cursor = '';
  for (let i = 0; i < 5 && my === scanId; i++) {
    try {
      const d = await gm('/v1/user/wallet_activity', { chain: g, wallet_address: addr, limit: 100, ...(cursor ? { cursor } : {}) });
      W.acts.push(...(d?.activities || [])); cursor = d?.next || '';
      W.actStep = `Read the latest ${W.acts.length} trades`; draw();
      if (!cursor || !(d?.activities || []).length) break;
    } catch (e) { W.actErr = e.message; break; }
  }
  if (my !== scanId) return;
  W.pos = positions(W.acts);
  // current price and liquidity
  try { W.ds = await dsTokens('solana', W.pos.map(p => p.ca).slice(0, 90)); } catch (e) { W.ds = {}; }
  W.actStep = ''; analyzeWallet(W); draw();
  // real balances for the biggest open bags
  const open = W.pos.filter(p => p.leftQty > 0).sort((a, b) => b.leftUsd - a.leftUsd).slice(0, 8);
  for (const p of open) {
    if (my !== scanId || gmBanned()) break;
    try { const d = await gm('/v1/user/wallet_token_balance', { chain: g, wallet_address: addr, token_address: p.ca }, 1); const b = d?.balances?.[0]; if (b) { p.realQty = +b.balance; p.verified = true; } } catch (e) {}
  }
  if (my !== scanId) return;
  analyzeWallet(W); W.done = true; draw();
}

/* group trades by token */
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
    // wallet held tokens from before the window we read: PnL only on the part with a known cost
    p.partial = p.realQty != null && p.realQty > known * 1.05 + 1;
    const pnlQty = p.partial ? Math.max(0, p.buyQty - p.sellQty) : p.leftQty;
    const costLeft = p.buyQty ? p.buyUsd * Math.min(1, pnlQty / p.buyQty) : 0;
    p.realized = p.sellUsd - (p.buyQty ? p.buyUsd * Math.min(1, p.sellQty / p.buyQty) : 0);
    p.unreal = pnlQty * p.price - costLeft;
    p.pnl = p.realized + p.unreal;
    const dead = !pr || (p.liq != null && p.liq < 1000) || (p.avgBuy && p.price && p.price <= p.avgBuy * 0.1);
    p.dead = dead;
    p.rugged = dead && p.buyUsd >= 20 && p.sellQty < p.buyQty * 0.7;      // rugged: token died before the wallet got 70% out
    p.escaped = dead && p.buyUsd >= 20 && p.sellQty >= p.buyQty * 0.7;     // escaped in time
    // risk of current bags
    const risk = [];
    if (!pr) risk.push('No trading pool left');
    else {
      if (p.liq != null && p.liq < 5000) risk.push(`Liquidity only ${usd(p.liq)}`);
      if (p.chg24 != null && p.chg24 <= -50) risk.push(`Down ${Math.round(-p.chg24)}% in 24h`);
      if (p.pairAge && Date.now() - p.pairAge < 864e5) risk.push('Pool under 1 day old');
      if (p.leftUsd && p.liq && p.leftUsd > p.liq * 0.2) risk.push('Bag is big vs liquidity, hard to exit');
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
  // wallet profile
  const tags = c.tags || [], hold = +ps.avg_holding_period || 0, trades = (+s.buy || 0) + (+s.sell || 0);
  const made = +c.created_token_count || 0;
  let kind = 'Trader';
  if (made >= 5) kind = `Serial token launcher (${made} tokens)`;
  else if (tags.includes('kol') || tags.includes('renowned') || c.twitter_username) kind = 'KOL';
  else if (tags.some(t => /sniper/.test(t)) || (hold && hold < 120 && trades > 300)) kind = 'Bot / sniper (ultra short holds)';
  else if (tags.some(t => /smart/.test(t))) kind = 'Smart money';
  else if (trades > 3000) kind = 'High-frequency trader';
  W.kind = kind;
}

/* ---------- render ---------- */
function renderWallet(W) {
  const s = W.s30, s7 = W.s7, ps = s?.pnl_stat || {}, c = s?.common || {}, pro = PLAN.isPro();
  const head = `<div class="vcard wcard"><div class="vtok"><span class="ph">${c.avatar ? '' : '👛'}</span><div><h2>${c.twitter_username ? '@' + esc(c.twitter_username) : 'Wallet ' + esc(short(W.addr))}<small>${esc(W.kind || '')}</small></h2>
    <div class="addr"><span class="ch solana">Solana</span><button type="button" data-copy="${esc(W.addr)}">${esc(short(W.addr))}</button><a class="pill" href="https://gmgn.ai/sol/address/${esc(W.addr)}" target="_blank" rel="noopener">GMGN</a><a class="pill" href="https://solscan.io/account/${esc(W.addr)}" target="_blank" rel="noopener">Solscan</a></div></div></div>`;
  if (W.s30 === undefined) { $('#repIn').innerHTML = head + '<p class="load">Reading the wallet from GMGN</p></div>'; return; }
  if (!s) { $('#repIn').innerHTML = head + `<div class="empty">Couldn’t read this wallet yet${W.s30Err ? ': ' + esc(W.s30Err) : ''}. ${gmBanned() ? 'GMGN is rate-limiting us, retry in a minute.' : ''}</div></div>`; return; }
  const r30 = +s.realized_profit || 0, r7 = s7 ? +s7.realized_profit || 0 : null, wr = ps.winrate != null ? +ps.winrate : null;
  const sum = W.sum;
  const buckets = [['Down 50%+', ps.pnl_lt_nd5_num, 'var(--red)'], ['Down <50%', ps.pnl_nd5_0x_num, '#ff9a8a'], ['Up <2x', ps.pnl_0x_2x_num, '#9fd3ff'], ['2x–5x', ps.pnl_2x_5x_num, 'var(--grn)'], ['5x+', ps.pnl_gt_5x_num, 'var(--yel)']];
  const bt = buckets.reduce((t, b) => t + (+b[1] || 0), 0) || 1;
  const posRow = p => `<tr data-ca="${esc(p.ca)}"><td><div class="tk">${p.logo ? `<img src="${esc(p.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(p.sym)}</span>`}<div><b>${esc(p.sym)}</b><small>${age(p.first * 1000)} ago</small></div></div></td>
    <td class="r">${usd(p.buyUsd)}</td><td class="r">${usd(p.sellUsd)}</td><td class="r">${p.leftQty ? usd(p.leftUsd) + (p.verified ? '' : ' <small class="mute">est.</small>') : '<span class="mute">exited</span>'}</td>
    <td class="r"><b class="${p.pnl >= 0 ? 'up' : 'dn'}">${p.pnl >= 0 ? '+' : ''}${usd(p.pnl)}</b>${p.partial ? '<br><small class="mute">recent buys only</small>' : ''}</td>
    <td>${p.rugged ? '<span class="cls" style="--c:var(--red)">Got rugged</span>' : p.escaped ? '<span class="cls" style="--c:var(--grn)">Escaped</span>' : p.dead ? '<span class="cls" style="--c:var(--mute)">Dead token</span>' : p.risk.length ? `<span class="cls" style="--c:var(--yel)">${esc(p.risk[0])}</span>` : ''}</td></tr>`;
  const P = (W.pos || []).slice().sort((a, b) => b.last - a.last);
  const FREE = 5;
  const histTable = W.pos ? `<div class="tscroll"><table class="hwt"><thead><tr><th>Token</th><th class="r">Bought</th><th class="r">Sold</th><th class="r">Holding</th><th class="r">PnL</th><th>Outcome</th></tr></thead><tbody>${(pro ? P.slice(0, 60) : P.slice(0, FREE)).map(posRow).join('')}${!pro && P.length > FREE ? `<tr class="lockcta"><td colspan="6"><b>🔒 ${P.length - FREE} more tokens this wallet played</b><br><small class="mute">Every play: how much in, how much out, PnL, rugged or escaped</small><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Unlock Premium</button></td></tr>` : ''}</tbody></table></div>` : `<p class="load">${esc(W.actStep || 'Reading the latest trades')}</p>`;
  const open = sum?.open || [];
  const openRows = open.slice(0, pro ? 20 : 3).map(p => `<div class="kolrow" data-ca="${esc(p.ca)}"><b><button type="button" class="linkb" data-ca="${esc(p.ca)}">${esc(p.sym)}</button></b><span>${usd(p.leftUsd)}</span><small>${p.risk.length ? `<span class="dn">${esc(p.risk.join(' · '))}</span>` : 'No danger signs from price and liquidity'}${p.verified ? '' : ' · est. balance'}</small></div>`).join('');
  $('#repIn').innerHTML = `${head}
    <div class="vstats wst">
      <div><small>30d realized PnL</small><b class="${r30 >= 0 ? 'up' : 'dn'}">${r30 >= 0 ? '+' : ''}${usd(r30)}</b></div>
      <div><small>7d</small><b class="${(r7 || 0) >= 0 ? 'up' : 'dn'}">${r7 == null ? '–' : (r7 >= 0 ? '+' : '') + usd(r7)}</b></div>
      <div><small>Winrate</small><b>${wr != null ? pc(wr) : '–'}</b></div>
      <div><small>Tokens played 30d</small><b>${num(+ps.token_num || 0, 0)}</b></div>
      <div><small>Buys / sells</small><b>${num(+s.buy || 0, 0)} / ${num(+s.sell || 0, 0)}</b></div>
      <div><small>Avg hold</small><b>${ps.avg_holding_period ? dur(+ps.avg_holding_period) : '–'}</b></div>
      <div><small>Balance</small><b>${num(+s.native_balance || 0, 2)} SOL</b></div>
      <div><small>Wallet age</small><b>${c.created_at ? dur(Date.now() / 1000 - c.created_at) : '–'}</b></div>
    </div>
    <p class="small">${c.fund_from || c.fund_from_address ? `First funded by: <b>${esc(c.fund_from || short(c.fund_from_address))}</b>${c.fund_amount ? ` (${num(+c.fund_amount, 2)} SOL)` : ''}. ` : ''}${+c.created_token_count ? `<b class="dn">This wallet has launched ${c.created_token_count} tokens.</b> ` : ''}${(c.tags || []).length ? 'GMGN tags: ' + c.tags.map(esc).join(', ') + '.' : ''}</p>
  </div>
  <div class="rgrid">
    <div class="card wide2"><h3><span class="dot" style="background:var(--yel)"></span>30d results</h3>
      <div class="cbar">${buckets.map(b => `<i style="width:${(+b[1] || 0) / bt * 100}%;background:${b[2]}" title="${b[0]} ${+b[1] || 0}"></i>`).join('')}</div>
      <div class="clg">${buckets.map(b => `<span><i style="background:${b[2]}"></i>${b[0]} <b>${+b[1] || 0}</b></span>`).join('')}</div>
      <p class="small">${+ps.pnl_lt_nd5_num ? `<b>${ps.pnl_lt_nd5_num}</b> tokens down 50%+ in 30d (usually rugs or top buys). ` : ''}${sum ? `Across ${sum.traded} tokens in the latest trades: <b class="dn">got rugged ${sum.rugged.length} times</b>${sum.lostRug ? ` (lost about ${usd(sum.lostRug)})` : ''}, escaped ${sum.escaped} times before the token died.` : ''}</p>
    </div>
    <div class="card"><h3><span class="dot" style="background:var(--red)"></span>Current bags</h3>
      ${!sum ? '<p class="load">Crunching</p>' : open.length ? `${sum.risky.length ? `<p class="small"><b class="dn">${sum.risky.length}</b> current bags show danger signs.</p>` : ''}${openRows}${!pro && open.length > 3 ? lockBox('<div class="kolrow"><b>…</b><span>…</span></div>'.repeat(Math.min(3, open.length - 3)), `${open.length - 3} more bags`, 'Value and risk of every bag') : ''}` : '<p class="mute small">No open bags in the latest trades.</p>'}
    </div>
    <div class="card full"><h3><span class="dot" style="background:var(--blue)"></span>Latest trade history <span class="mute small" style="font-weight:600">${sum?.span ? `${(W.acts || []).length} trades, since ${age(sum.span[0] * 1000)} ago` : ''}</span></h3>
      ${histTable}
      <p class="note">PnL per token comes from the trades we could read (up to the latest 500) and current DexScreener prices. "Got rugged" = the token died (pool gone, liquidity under $1K or price under 10% of entry) before the wallet sold 70%.</p>
    </div>
  </div>`;
}
