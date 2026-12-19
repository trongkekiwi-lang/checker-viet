/* Degen Eye top — top KOL board and smart money feed.
 * Ideas from solana-alpha-tracker (MIT): sourced KOL list, PnL ranking, "unusual size" vs the wallet's average buy. */
const TOP = { stats: ld('soi.topStats', {}), sort: 'score', busy: false, sm: [], smSide: 'all' };
const TOP_TTL = 36e5;

function topCandidates() {
  if (TOP.server?.length) return TOP.server.map(r => ({ addr: r.addr, name: r.name, av: r.av, src: 'gmgn', wallets: r.wallets }));
  const m = new Map();
  (window.SOI_VERIFIED || []).forEach(k => m.set(k.a, { addr: k.a, name: k.n, src: 'verified' }));
  // most active KOLs in the GMGN feed
  const cnt = {};
  (FEED.list || []).filter(x => x._c === 'solana' && x.maker_info?.twitter_username).forEach(x => { cnt[x.maker] = cnt[x.maker] || { n: 0, name: '@' + x.maker_info.twitter_username, av: x.maker_info.avatar }; cnt[x.maker].n++; });
  Object.entries(cnt).sort((a, b) => b[1].n - a[1].n).slice(0, 14).forEach(([a, v]) => { const o = m.get(a) || { addr: a, name: v.name, src: 'gmgn' }; o.av = o.av || v.av; m.set(a, o); });
  return [...m.values()];
}
function topScore(s) {
  const st = s.pnl_stat || {}, n = +st.token_num || 0, pnl = +s.realized_profit || 0, win = +st.winrate || 0, x5 = +st.pnl_gt_5x_num || 0;
  if (n < 3) return null;                                           // too few plays to judge
  const conf = Math.min(1, n / 8);                                   // fewer plays = less confidence
  const pnlPart = Math.sign(pnl) * Math.min(1, Math.log10(1 + Math.abs(pnl)) / 5.5);  // more profit = more points, caps around $300K
  return Math.round(Math.max(0, Math.min(100, (50 + pnlPart * 45 + (Math.min(win, 0.75) - 0.4) * 40 + Math.min(x5, 5) * 2) * (0.55 + 0.45 * conf))));
}
/* shared board file built offline by scripts/kolboard.js (one slow GMGN pass for everyone); falls back to scoring in the browser */
async function loadTopServer() {
  try {
    const r = await fetch('data/kolboard.json', { cache: 'no-cache' }); if (!r.ok) return false;
    const d = await r.json(); if (!d.rows?.length) return false;
    TOP.server = d.rows; TOP.at = d.at;
    d.rows.forEach(x => { TOP.stats[x.addr] = { t: d.at, s: x.s }; });
    renderTop(null, '');
    return true;
  } catch (e) { return false; }
}
async function loadTop(force) {
  if (TOP.busy) return; TOP.busy = true;
  if (await loadTopServer()) { TOP.busy = false; return; }
  const cands = topCandidates();
  const todo = cands.filter(c => force || !TOP.stats[c.addr] || Date.now() - TOP.stats[c.addr].t > TOP_TTL).slice(0, 24);
  let i = 0; TOP.waits = 0;
  renderTop(cands, todo.length ? `Scoring ${todo.length} KOLs…` : '');
  for (const c of todo) {
    while (RS.cur && !RS.cur.done) await sleep(2000);             // leave the rate limit to CA scans
    try {
      const d = await gm('/v1/user/wallet_stats', { chain: 'sol', wallet_address: c.addr, period: '7d' }, 1);
      const s = Array.isArray(d) ? d[0] : d;
      TOP.stats[c.addr] = { t: Date.now(), s: { realized_profit: s?.realized_profit, total_cost: s?.total_cost, pnl_stat: s?.pnl_stat, last_timestamp: s?.last_timestamp, tw: s?.common?.twitter_username, av: s?.common?.avatar, fans: s?.common?.twitter_fans_num } };
    } catch (e) { if (gmBanned()) { if (++TOP.waits > 2) break; await sleep(GMGN.banUntil - Date.now() + 1500); } }
    if (++i % 4 === 0) { sv('soi.topStats', TOP.stats); renderTop(cands, `Scoring ${i}/${todo.length} KOLs…`); }
  }
  sv('soi.topStats', TOP.stats); TOP.busy = false; renderTop(cands, '');
}
function topRows(cands) {
  return (cands || topCandidates()).map(c => { const r = TOP.stats[c.addr]; if (!r) return null; const s = r.s, st = s.pnl_stat || {}; const sc = topScore(s); if (sc == null) return null;
    return { ...c, s, sc, pnl: +s.realized_profit || 0, win: +st.winrate || 0, n: +st.token_num || 0, x5: +st.pnl_gt_5x_num || 0, hold: +st.avg_holding_period || 0, avg: (+s.total_cost || 0) / Math.max(1, +st.token_num || 1), name: s.tw ? '@' + s.tw : c.name, av: s.av || c.av };
  }).filter(Boolean).sort((a, b) => b.n - a.n).filter((r, i, a) => a.findIndex(x => x.name.toLowerCase() === r.name.toLowerCase()) === i);
}
const holdTxt = sec => !sec ? '–' : sec < 3600 ? Math.round(sec / 60) + 'm' : sec < 86400 ? (sec / 3600).toFixed(1) + 'h' : (sec / 86400).toFixed(1) + 'd';
function renderTop(cands, msg) {
  const rows = topRows(cands), k = { score: 'sc', pnl: 'pnl', win: 'win', x5: 'x5' }[TOP.sort];
  rows.sort((a, b) => b[k] - a[k] || b.sc - a.sc);
  TOP.rank = rows.slice(0, 10).map(r => r.addr);
  $('#topTxt').textContent = msg || `${rows.length} KOLs · scored at ${new Date(Math.max(0, ...rows.map(r => TOP.stats[r.addr].t))).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  if (!rows.length) { $('#topBody').innerHTML = `<tr><td colspan="10" class="mute" style="padding:24px 10px"><span class="load">Pulling every wallet's stats from GMGN</span></td></tr>`; return; }
  const recent = {};
  (FEED.list || []).filter(x => x.side === 'buy').forEach(x => { if (!recent[x.maker]) recent[x.maker] = x; });
  const sc = v => v >= 70 ? 'var(--grn)' : v >= 50 ? 'var(--yel)' : 'var(--red)';
  const pro = PLAN.isPro();
  $('#topBody').innerHTML = rows.slice(0, pro ? 30 : FREE_TOP + 4).map((r, i) => {
    const last = recent[r.addr], mine = S.kols.some(x => same(x.addr, r.addr));
    return `<tr${!pro && i >= FREE_TOP ? ' class="lockrow" aria-hidden="true"' : ''}><td class="rank">${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</td>
      <td><div class="tk">${r.av ? `<img src="${esc(r.av)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(r.name)}</span>`}<div><b><a href="${expAddr('solana', esc(r.addr))}" target="_blank" rel="noopener">${esc(r.name)}</a></b><small>${esc(short(r.addr))}${r.src === 'verified' ? ' · <span class="vf" title="Wallet with a public source">✓ sourced</span>' : ''}</small></div></div></td>
      <td class="r"><b class="scb" style="--c:${sc(r.sc)}">${r.sc}</b></td>
      <td class="r"><b class="${r.pnl >= 0 ? 'up' : 'dn'}">${r.pnl >= 0 ? '+' : ''}${usd(r.pnl)}</b></td>
      <td class="r"><span class="wr"><i style="width:${(r.win * 100).toFixed(0)}%"></i></span> ${(r.win * 100).toFixed(0)}%</td>
      <td class="r hide-s">${r.n}</td><td class="r hide-s">${r.x5 ? `<b style="color:var(--pink)">${r.x5}</b>` : '0'}</td><td class="r hide-s">${holdTxt(r.hold)}</td>
      <td class="hide-s">${last ? `<button type="button" class="tag hot" data-ca="${esc(last.base_address)}" style="border:0;cursor:pointer">${esc(last.base_token?.symbol || short(last.base_address))} · ${age(last.timestamp * 1000)}</button>` : '<span class="mute">–</span>'}</td>
      <td class="r">${mine ? '<span class="mute small">Tracking</span>' : `<button type="button" class="btn" data-follow="${esc(r.addr)}" data-name="${esc(r.name)}">+ Track</button>`}</td></tr>`;
  }).join('') + (pro || rows.length <= FREE_TOP ? '' : `<tr class="lockcta"><td colspan="10"><b>🔒 ${rows.length - FREE_TOP} more KOLs on the leaderboard</b><br><small class="mute">Full board, sort by PnL, winrate, 5x plays, plus alerts when a top 10 KOL buys</small><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Unlock Premium</button></td></tr>`);
}
$('#topBody').addEventListener('click', e => {
  const f = e.target.closest('[data-follow]');
  if (f) { if (addK(f.dataset.name, f.dataset.follow, f.dataset.name.startsWith('@') ? f.dataset.name : '')) { sv('soi.kols', S.kols); renderKols(); renderTop(); toast('Added to my wallets'); } return; }
  const a = e.target.closest('button[data-ca]'); if (a) check(a.dataset.ca);
});
$('#topSort').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; TOP.sort = b.dataset.v; setSeg('#topSort', TOP.sort); renderTop(); });

/* ---------- smart money ---------- */
function typicalSize(addr) { const r = TOP.stats[addr]?.s; if (!r) return 0; return (+r.total_cost || 0) / Math.max(1, +r.pnl_stat?.token_num || 1); }
async function loadSmart() {
  const all = [];
  for (const c of ['solana', 'bsc']) { try { const d = await gm('/v1/user/smartmoney', { chain: GC[c], limit: 50 }, 1); (d?.list || []).forEach(x => { x._c = c; all.push(x); }); } catch (e) {} }
  if (!all.length) { $('#smTxt').textContent = gmBanned() ? 'GMGN is rate-limiting us, retry in a minute' : 'No data yet'; return; }
  all.sort((a, b) => b.timestamp - a.timestamp);
  // each wallet's average buy size, from this feed (buys)
  const avg = {}; all.filter(x => x.side === 'buy').forEach(x => { const a = avg[x.maker] = avg[x.maker] || { s: 0, n: 0 }; a.s += +x.amount_usd || 0; a.n++; });
  all.forEach(x => { const t = typicalSize(x.maker) || (avg[x.maker]?.n >= 3 ? avg[x.maker].s / avg[x.maker].n : 0); x._mult = t > 20 && x.side === 'buy' ? (+x.amount_usd || 0) / t : 0; });
  TOP.sm = all;
  $('#smTxt').textContent = `${all.length} latest trades · ${new Date().toLocaleTimeString('en-US')}`;
  renderSmart(); runSmartAlerts(all);
}
function renderSmart() {
  const all = TOP.sm, f = TOP.smSide;
  const g = {};
  all.filter(x => x.side === 'buy' && Date.now() / 1000 - x.timestamp < 3600 && !SKIP_SYM.has((x.base_token?.symbol || '').toUpperCase())).forEach(x => { const k = x.base_address; const o = g[k] = g[k] || { sym: x.base_token?.symbol, logo: x.base_token?.logo, set: new Set(), usd: 0, c: x._c }; o.set.add(x.maker); o.usd += +x.amount_usd || 0; });
  const pro = PLAN.isPro();
  const hot = Object.entries(g).sort((a, b) => b[1].set.size - a[1].set.size || b[1].usd - a[1].usd).slice(0, 10);
  const mx = Math.max(1, ...hot.map(h => h[1].set.size));
  const hb = ([a, v]) => `<button type="button" data-ca="${esc(a)}"><span class="tk">${v.logo ? `<img src="${esc(v.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="ph2">${initials(v.sym)}</span>`}<b>${esc(v.sym)}</b></span><span class="bar"><i style="width:${(v.set.size / mx * 100).toFixed(0)}%"></i></span><small><b>${v.set.size}</b> wallets · ${usd(v.usd)}</small></button>`;
  $('#smHot').innerHTML = hot.length ? (pro || hot.length <= FREE_SM ? hot.map(hb).join('') : hot.slice(0, FREE_SM).map(hb).join('') + lockBox(hot.slice(FREE_SM).map(hb).join(''), `${hot.length - FREE_SM} more tokens being accumulated`, 'See what smart money is loading before it sends')) : '<p class="mute small">Smart money hasn\'t loaded anything in the last hour.</p>';
  const list = all.filter(x => f === 'all' || (f === 'buy' && x.side === 'buy') || (f === 'big' && x._mult >= 3)).slice(0, 60);
  const fi = x => {
    const tags = (x.maker_info?.tags || []).filter(t => /smart|kol|renowned|sniper/.test(t)).slice(0, 2);
    const n = x.maker_info?.twitter_username ? '@' + x.maker_info.twitter_username : (x.maker_info?.name || short(x.maker));
    return `<div class="fi" data-ca="${esc(x.base_address)}"><span class="sd ${x.side === 'buy' ? 'b' : 's'}">${x.side === 'buy' ? 'BUY' : 'SELL'}</span><div><b>${esc(n)}</b> <small>${x.side === 'buy' ? 'aped' : 'dumped'} <b>${esc(x.base_token?.symbol || short(x.base_address))}</b> · ${esc(CH[x._c])}${tags.length ? ' · ' + tags.map(esc).join(', ') : ''}</small>${x._mult >= 3 ? `<span class="big">${x._mult.toFixed(1)}× their usual size</span>` : ''}</div><div style="text-align:right"><b>${usd(x.amount_usd)}</b><br><small>${age(x.timestamp * 1000)} ago</small></div></div>`;
  };
  const nBig = all.filter(x => x._mult >= 3).length, FREE_FEED = 8;
  $('#smFeed').innerHTML = (pro || list.length <= FREE_FEED ? list.map(fi).join('') : list.slice(0, FREE_FEED).map(fi).join('') + lockBox(list.slice(FREE_FEED, FREE_FEED + 6).map(fi).join(''), `${list.length - FREE_FEED} more trades${nBig ? `, ${nBig} of them unusual size` : ''}`, 'The full smart money feed, filter for 3x-size buys')) || '<p class="mute small" style="padding:10px">Nothing matches this filter.</p>';
}
$('#smSide').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.v === 'big' && !PLAN.isPro()) return openUpgrade('Filtering smart money\'s unusual size buys is a Premium feature.'); TOP.smSide = b.dataset.v; setSeg('#smSide', TOP.smSide); renderSmart(); });
['#smHot', '#smFeed'].forEach(sel => $(sel).addEventListener('click', e => { const d = e.target.closest('[data-ca]'); if (d) check(d.dataset.ca); }));

const SMSEEN = { first: true };
function runSmartAlerts(all) {
  if (SMSEEN.first) { SMSEEN.first = false; return; }
  if (AL.cfg.smart === false || !PLAN.isPro()) return;
  const g = {};
  all.filter(x => x.side === 'buy' && Date.now() / 1000 - x.timestamp < 900).forEach(x => { (g[x.base_address] = g[x.base_address] || { sym: x.base_token?.symbol, set: new Set() }).set.add(x.maker); });
  for (const [ca, v] of Object.entries(g)) if (v.set.size >= 3) fire('sm:' + ca + ':' + Math.floor(Date.now() / 9e5), `${v.set.size} smart money wallets loading ${v.sym}`, 'in the last 15 min', ca);
}

/* the shared board file needs no GMGN, so show it right away instead of waiting for the KOL feed */
loadTopServer();
