/* Degen Eye report — x-ray a CA: load data step by step, run engine + verdict, render the report */
const KIND = { dev: ['#ffd60a', 'Dev / creator'], kol: ['#ff3d8b', 'KOL'], rat: ['#ff8a00', 'Sniper / bundler / insider'], sm: ['#00c2a8', 'Smart money'], lp: ['#3b4dff', 'Pool / LP'], lock: ['#12b76a', 'Lock / burn'], cex: ['#9aa0c8', 'CEX / contract'], h: ['#5d6396', 'Holder'] };
const OPC = ['#ff3d8b', '#ff8a00', '#00c2a8', '#ffd60a', '#7d8bff', '#e8452c', '#12b76a', '#c46bff', '#3ec8ff', '#ff9ecb'];
const WHY = { funder: 'same funding wallet', funder2: 'shared funding 2 hops back', funder3: 'shared funding 3 hops back', direct: 'sent to each other', pack: 'bought in the same second, similar size' };
const BANDVN = { CLEAN: ['Clean af', 'var(--grn)'], OK: ['Mid, looks fine', 'var(--grn)'], RISKY: ['Sketchy', 'var(--yel)'], DANGER: ['Rug alert', 'var(--red)'], TOO_EARLY: ['Too early to call', 'var(--line)'] };
const PARTVN = { operator: 'Biggest crew’s dump power', virgin: 'Fresh wallets in the top', transfer: 'Bags sent in, not bought', sniper: 'Snipers still sitting on bags', concentration: 'How top-heavy the top 20 is' };
const RUGVN = { linked: 'linked wallets', transfer: 'transfer receivers', fresh: 'brand-new wallets', bundle: 'snipers, bundlers not sold' };
const LVL = { red: 'var(--red)', yellow: 'var(--yel)', green: 'var(--grn)' };
const CEX_RE = /binance|okx|coinbase|bybit|kraken|kucoin|gate|mexc|bitget|htx|huobi|crypto\.com|bitfinex|bitstamp|upbit|bithumb|exchange|cex/i;

let scanId = 0;
const RS = { cur: null };

/* ---------- load data ---------- */
async function check(raw) {
  const ca = (raw || '').trim();
  if (!isEvm(ca) && !isSol(ca)) { toast('That’s not a valid CA or wallet'); return; }
  if (!planGateScan(ca)) return;
  const my = ++scanId;
  $('#caIn').value = ca;
  try { history.replaceState(null, '', '#' + ca); } catch (e) {}
  const sec = $('#report'); sec.hidden = false;
  $('#repIn').innerHTML = `<div class="skel"><p class="load">X-raying ${esc(short(ca))}</p></div>`;
  sec.scrollIntoView({ behavior: still ? 'auto' : 'smooth' });

  const R = { ca, my, steps: {} }; RS.cur = R;
  let pairs = [];
  const kindP = isSol(ca) ? solKind(ca) : null;
  if (isSol(ca) && typeof loadXCoin === 'function') loadXCoin(R, () => { if (my === scanId && R.P !== undefined) renderReport(R); });
  if (isSol(ca) && typeof loadPfCoin === 'function') loadPfCoin(R, () => { if (my === scanId && R.P !== undefined) renderReport(R); });
  try { pairs = (await dsTokenPairs(ca)).filter(p => same(p.baseToken?.address, ca)); } catch (e) { R.dsErr = e.message; }
  if (my !== scanId) return;
  // no pool: might be a wallet, not a token
  if (!pairs.length && kindP && (await kindP) === 'wallet') { if (my !== scanId) return; addRecentW(ca); return checkWallet(ca, my); }
  if (my !== scanId) return;
  RW.cur = null;
  pairs.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  R.pairs = pairs; R.P = pairs[0] || null;
  R.chain = R.P?.chainId || (isSol(ca) ? 'solana' : 'bsc');
  if (!GC[R.chain]) { $('#repIn').innerHTML = `<div class="empty">This token lives on ${esc(R.P.chainId)}. We only do Solana, BSC and Robinhood for now.</div>`; return; }
  const draw = () => { if (my === scanId) renderReport(R); };
  draw();

  // non-GMGN sources run in parallel
  const side = [
    J(`https://api.geckoterminal.com/api/v2/networks/${GT_NET[R.chain]}/tokens/${ca}/info`).then(r => R.gt = r.data?.attributes || null, () => R.gt = null).then(draw),
    J(`${DS}/orders/v1/${R.chain}/${ca}`).then(o => R.orders = Array.isArray(o) ? o : (o?.orders || []), () => R.orders = []).then(draw),
    findMetas(ca).then(m => R.metaHits = m, () => R.metaHits = []).then(draw),
  ];
  loadNarrative(R, draw);

  // GMGN-independent sources: Solana RPC (mint/freeze) and GoPlus (holders, security), always run so no field stays empty
  const base = [
    R.chain === 'solana' ? solMint(ca).then(v => R.rpc = v, () => R.rpc = null).then(draw) : Promise.resolve(),
    goplus(R.chain, ca).then(v => R.gp = v, () => R.gp = null).then(draw),
    R.chain === 'solana' ? rugcheck(ca).then(v => R.rc = v, () => R.rc = null).then(draw) : Promise.resolve(),
  ];
  await gmPart(R, draw);
  if (my !== scanId) return;
  if (!R.gi && !R.P) { $('#repIn').innerHTML = `<div class="empty">Can’t find token <b>${esc(ca)}</b> on DexScreener or GMGN.${R.dsErr ? ' Network error: ' + esc(R.dsErr) : ''} <button type="button" class="btn" id="retry">Retry</button></div>`; $('#retry').onclick = () => check(ca); return; }
  await Promise.allSettled([...side, ...base]);
  if (my !== scanId) return;
  if (!R.hRaw?.length && R.rc?.topHolders?.length) { R.hRaw = rcHolders(R.rc); R.hFallback = 'RugCheck'; runEngine(R); }
  else if (!R.hRaw?.length && R.gp?.holders?.length) { R.hRaw = gpHolders(R.gp, R); R.hFallback = 'GoPlus'; runEngine(R); }
  if (R.chain === 'solana' && R.hFallback) rpcEnrich(R, draw);     // no per-wallet data yet: read SOL balances straight from chain
  R.done = true; draw();
  recordKolHits(R);
  // GMGN rate-limited: auto retry when it expires (max 3 times) to fill in the real numbers
  for (let k = 0; k < 8 && gmMissing(R) && my === scanId; k++) {
    if (k === 7) R.lastTry = true;
    if (GMGN.banUntil - Date.now() > 120e3) break;   // long ban: show what we have now instead of spinning
    R.retryAt = Math.max(GMGN.banUntil, Date.now()) + 1500; draw();
    await sleep(R.retryAt - Date.now());
    if (my !== scanId) return;
    R.retryAt = 0; R.retrying = true; draw();
    await gmPart(R, draw);
    R.retrying = false;
    if (my !== scanId) return;
    draw(); recordKolHits(R);
  }
  if (my === scanId && gmMissing(R)) { R.gaveUp = true; draw(); }
}
const gmMissing = R => !R.gi || !R.sec || (!R.hRaw?.length || R.hFallback) || (R.gi?.dev?.creator_address && !R.dev) || R.kolH == null || R.traders === null || R.devAct === null || R.deep === false;

/* GMGN part: only refetch what is missing, redraw after each step */
async function gmPart(R, draw) {
  const g = GC[R.chain], ca = R.ca;
  const step = (k, pr) => pr.then(v => { R[k] = v; delete R.steps[k + 'Err']; }, e => { if (R[k] === undefined) R[k] = null; R.steps[k + 'Err'] = e.message; }).then(draw);
  const need = k => R[k] == null;
  await Promise.all([
    need('gi') ? step('gi', gm('/v1/token/info', { chain: g, address: ca })) : 0,
    need('sec') ? step('sec', gm('/v1/token/security', { chain: g, address: ca })) : 0,
    (!R.hRaw?.length || R.hFallback) ? gm('/v1/market/token_top_holders', { chain: g, address: ca, limit: 100 }).then(d => { if (d?.list?.length && (!d.list[0]?.token_address || same(d.list[0].token_address, ca))) { R.hRaw = d.list; R.hFallback = false; R.hs = null; } }, e => { R.steps.hRawErr = e.message; if (R.hRaw === undefined) R.hRaw = null; }).then(draw) : 0,
  ]);
  if (R.my !== scanId) return;
  addRecent(R);
  const creator = R.gi?.dev?.creator_address;
  await Promise.all([
    creator && need('dev') ? step('dev', gm('/v1/user/created_tokens', { chain: g, wallet_address: creator }).then(devSummary)) : 0,
    need('kolH') ? step('kolH', gm('/v1/market/token_top_holders', { chain: g, address: ca, limit: 50, tag: 'renowned' }).then(d => d?.list || [])) : 0,
  ]);
  if (R.my !== scanId) return;
  runEngine(R); draw();
  const extra = onchainExtra(R, draw, creator);
  if (!R.hFallback && R.hRaw?.length && !R.traced) { await traceFunders(R, draw); R.traced = true; if (R.my !== scanId) return; runEngine(R); draw(); }
  await extra;
  if (R.my !== scanId) return;
  if (!R.hFallback && R.hRaw?.length && !R.deep) { R.deep = true; await deepWallets(R, draw); }
}
/* Solana RPC fallback for the holder x-ray: SOL balance. (The public RPC keeps only recent history,
 * so wallet age and funder can't be read from it reliably; those wait for the full data.)
 * Only used when GMGN's per-wallet data is missing; GMGN data replaces it when it arrives. */
const RPC_URL = 'https://solana-rpc.publicnode.com';
async function rpc(method, params, tries = 3) {
  for (let k = 0; ; k++) {
    try {
      const r = await J(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, 20000);
      if (r.error) throw new Error(r.error.message);
      return r.result;
    } catch (e) { if (k >= tries - 1) throw e; await sleep(1200 * (k + 1)); }   // public RPC throttles bursts
  }
}
async function rpcEnrich(R, draw) {
  const my = R.my, raw = R.hRaw;
  const list = raw.filter(x => !(+x.addr_type) && isSol(x.address || '')).slice(0, 25);
  if (!list.length) return;
  R.rpcStep = 0; R.rpcN = list.length;
  const one = async x => {
    try {
      if (x.native_balance == null) { const b = await rpc('getBalance', [x.address]); if (b?.value != null) x.native_balance = b.value; }
    } catch (e) {}
  };
  for (let i = 0; i < list.length; i += 4) {
    if (my !== scanId || R.hRaw !== raw) return;
    await Promise.all(list.slice(i, i + 4).map(one));
    R.rpcStep = Math.min(list.length, i + 4);
    R.hs = null; runEngine(R); draw();
  }
  R.rpcStep = R.rpcN;
}
/* extra onchain data: what the dev did with this token, how fast they dumped old ones, top traders (wash trading) */
async function onchainExtra(R, draw, creator) {
  const g = GC[R.chain], ca = R.ca, my = R.my;
  const done = () => { if (my !== scanId) return; runEngine(R); draw(); };
  const jobs = [];
  if (creator && R.devAct == null) jobs.push(gm('/v1/user/wallet_activity', { chain: g, wallet_address: creator, token_address: ca, limit: 100 }).then(d => { R.devAct = d?.activities || []; }, () => { R.devAct = null; }).then(done));
  if (creator && R.devSells == null) jobs.push(gm('/v1/user/wallet_activity', { chain: g, wallet_address: creator, type: 'sell', limit: 100 }, 1).then(d => { R.devSells = d?.activities || []; }, () => { R.devSells = null; }).then(done));
  if (R.traders == null) jobs.push(gm('/v1/market/token_top_traders', { chain: g, address: ca, limit: 100 }).then(d => { R.traders = d?.list || []; }, () => { R.traders = null; }).then(done));
  // wallets sending tokens to many holders: read balance and account type via RPC (free) to spot CEXes
  if (R.chain === 'solana' && R.hRaw?.length && !R.acct) {
    const c = {}; R.hRaw.forEach(x => { const a = x.token_transfer_in?.address; if (a) c[a] = (c[a] || 0) + 1; });
    const ds = [...Object.keys(c).filter(a => c[a] >= 3).slice(0, 10), ...R.hRaw.filter(x => !(+x.addr_type)).slice(0, 40).map(x => x.address)];
    R.acct = {};
    if (ds.length) jobs.push(J('https://solana-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getMultipleAccounts', params: [ds, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }] }) }, 10000)
      .then(r => { (r.result?.value || []).forEach((v, i) => { R.acct[ds[i]] = v ? { sol: v.lamports / 1e9, prog: v.owner !== '11111111111111111111111111111111' || v.executable } : { sol: 0 }; }); }, () => {}).then(done));
  }
  await Promise.all(jobs);
}
/* per-wallet history: 30d wallet_stats for big unknown holders (5 rate limit points each) */
async function deepWallets(R, draw) {
  const g = GC[R.chain], my = R.my, fx = R.fx;
  if (!fx) return;
  R.ws = R.ws || {};
  const pick = fx.W.filter(o => !o.infra && o.cls !== 'cex' && o.cls !== 'pool' && !R.ws[o.addr]).sort((a, b) => (b.score >= 1) - (a.score >= 1) || b.pct - a.pct).slice(0, 10);
  const creator = R.gi?.dev?.creator_address;
  if (creator && !R.ws[creator]) pick.unshift({ addr: creator });
  let i = 0;
  for (const o of pick) {
    if (my !== scanId) break;
    if (gmBanned()) { R.deep = false; break; }
    R.traceStep = `Reading wallet history: ${++i}/${pick.length}`; draw();
    try { const d = await gm('/v1/user/wallet_stats', { chain: g, wallet_address: o.addr, period: '30d' }, 1); const w = Array.isArray(d) ? d[0] : d; if (w) R.ws[o.addr] = w; } catch (e) {}
    if (i % 3 === 0 && my === scanId) { runEngine(R); draw(); }
  }
  if (my !== scanId) return;
  R.traceStep = ''; runEngine(R); draw();
}
/* mint / freeze authority read straight from chain (like Solscan) */
async function solMint(ca) {
  const r = await J('https://solana-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [ca, { encoding: 'jsonParsed' }] }) });
  const info = r.result?.value?.data?.parsed?.info; if (!info) return null;
  return { mintAuth: info.mintAuthority || null, freezeAuth: info.freezeAuthority || null, supply: +info.supply / 10 ** (+info.decimals || 0), decimals: +info.decimals, t22: r.result.value.owner === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' };
}
/* merge every source for the contract section: GMGN → RPC → GoPlus; null when truly unknown */
function contractFacts(R) {
  const s = R.sec || {}, gp = R.gp || {}, rpc = R.rpc;
  const pick = (...v) => v.find(x => x !== undefined && x !== null);
  const st = o => o && o.status !== undefined ? +o.status !== 1 : undefined;   // GoPlus: status 1 = authority still active
  const rc = R.rc || null, rcm = rc?.token;
  const mint = pick(s.renounced_mint, rpc ? !rpc.mintAuth : undefined, rcm ? !rcm.mintAuthority : undefined, st(gp.mintable));
  const freeze = pick(s.renounced_freeze_account, rpc ? !rpc.freezeAuth : undefined, rcm ? !rcm.freezeAuthority : undefined, st(gp.freezable));
  const lockPct = s.lock_summary ? +s.lock_summary.lock_percent : undefined;
  let lp = s.burn_status === 'burn' ? 'burn' : lockPct > 0 ? 'lock' : (s.burn_status !== undefined || lockPct !== undefined) ? 'none' : undefined;
  let lpPct = lockPct, lpSrc = lp ? 'Onchain' : '';
  if (!lp && rc?.markets?.length) {   // RugCheck: LP locked/burned in the biggest pool
    const amm = rc.markets.filter(x => !/dlmm|clmm|whirlpool|concentrated/i.test(x.marketType || ''));   // concentrated pools have no LP token to burn
    const m = (amm.length ? amm : rc.markets).slice().sort((a, b) => (+b.lp?.quoteUSD || 0) + (+b.lp?.baseUSD || 0) - (+a.lp?.quoteUSD || 0) - (+a.lp?.baseUSD || 0))[0];
    const v = +m?.lp?.lpLockedPct; if (isFinite(v)) { lpPct = v / 100; lp = v >= 50 ? 'burn' : 'none'; lpSrc = 'RugCheck'; }
  }
  const fee = gp.transfer_fee && Object.keys(gp.transfer_fee).length ? +gp.transfer_fee.fee_rate / 1e4 || 0 : (R.gp ? 0 : undefined);
  return {
    mint, freeze, lp, lockPct: lpPct, lpSrc,
    buyTax: pick(s.buy_tax !== undefined ? +s.buy_tax : undefined, gp.buy_tax !== undefined ? +gp.buy_tax : undefined, R.chain === 'solana' ? fee : undefined),
    sellTax: pick(s.sell_tax !== undefined ? +s.sell_tax : undefined, gp.sell_tax !== undefined ? +gp.sell_tax : undefined, R.chain === 'solana' ? fee : undefined),
    holders: pick(R.gi?.holder_count ? +R.gi.holder_count : undefined, gp.holder_count ? +gp.holder_count : undefined, rc?.totalHolders ? +rc.totalHolders : undefined),
    holdersSrc: R.gi?.holder_count ? '' : gp.holder_count ? 'GoPlus' : rc?.totalHolders ? 'RugCheck' : '',
    src: [R.sec && 'Degen Eye', rpc && 'Solana RPC', !R.sec && rc && 'RugCheck', !R.sec && R.gp && 'GoPlus'].filter(Boolean).join(', '),
  };
}

/* top holders from RugCheck: use the owner wallet, tag pool/locker/creator via knownAccounts */
function rcHolders(rc) {
  const known = rc.knownAccounts || {};
  return rc.topHolders.map(h => {
    const a = h.owner || h.address, k = known[a] || known[h.address] || {};
    const infra = k.type === 'AMM' ? 2 : k.type === 'LOCKER' ? 1 : 0;
    return { address: a, balance: +h.uiAmount || 0, amount_percentage: (+h.pct || 0) / 100, addr_type: infra, name: k.type === 'CREATOR' ? 'Dev' : (k.name || ''), exchange: k.name || '', tags: [...(h.insider ? ['rat_trader'] : []), ...(k.type === 'CREATOR' ? ['creator'] : [])] };
  });
}
function gpHolders(g, R) {
  const pools = new Set((R.pairs || []).map(p => p.pairAddress));
  return g.holders.map(h => { const a = h.account || h.address; return { address: a, balance: +h.balance || 0, amount_percentage: +h.percent || 0, addr_type: +h.is_locked === 1 ? 1 : (pools.has(a) || /pool|amm|raydium|pump|meteora|orca/i.test(h.tag || '') ? 2 : 0), name: h.tag || '', exchange: h.tag || '', tags: [] }; });
}
function devSummary(d) {
  if (!d) return null;
  const now = Date.now() / 1000;
  const toks = d.tokens || [];
  d.dead = toks.filter(t => +t.market_cap < 5000 && now - (+t.create_timestamp || now) > 86400).length;
  d.listed = toks.length;
  return d;
}

/* X narrative: /api/narrative (Grok x_search, backup twitterapi.io), only when running on Vercel */
async function loadNarrative(R, draw) {
  if (!/^https?:$/.test(location.protocol)) { R.xn = { ok: false, offline: true }; return; }
  const full = PLAN.isPro(), ck = 'soi.xn.' + (full ? 'p.' : '') + R.ca, c = ld(ck, null);
  if (c && Date.now() - c.at < 6e5) { R.xn = c; draw(); return; }
  R.xn = undefined;
  // wait for the token name from DexScreener/GMGN so Grok searches the right ticker
  for (let i = 0; i < 20 && !(R.P || R.gi) && R.my === scanId; i++) await sleep(300);
  const m = tokenMeta(R);
  try {
    const j = await J(`/api/narrative?ca=${encodeURIComponent(R.ca)}&sym=${encodeURIComponent(m.sym)}&name=${encodeURIComponent(m.name)}${full && PLAN.st.token ? '&t=' + encodeURIComponent(PLAN.st.token) : ''}`, {}, 65000);
    R.xn = j; if (j.ok) sv(ck, j);
  } catch (e) { R.xn = { ok: false, err: e.message }; }
  draw();
}
async function findMetas(ca) {
  if (!S.metas) await loadMetas();
  S.metaCache = S.metaCache || {};
  const out = [];
  await Promise.allSettled((S.metas || []).slice(0, 8).map(async m => {
    let c = S.metaCache[m.slug];
    if (!c || Date.now() - c.t > 3e5) { const r = await J(`${DS}/metas/meta/v1/${encodeURIComponent(m.slug)}`); c = S.metaCache[m.slug] = { t: Date.now(), set: new Set((r.pairs || []).map(p => (p.baseToken?.address || '').toLowerCase())) }; }
    if (c.set.has(ca.toLowerCase())) out.push(m.name);
  }));
  return out;
}

/* normalize GMGN holders for the engine */
function normHolders(R) {
  const gi = R.gi || {}, launch = +gi.open_timestamp || +gi.creation_timestamp || (R.P?.pairCreatedAt ? R.P.pairCreatedAt / 1000 : 0);
  R.launchTs = launch;
  // only wallets that fit this chain's address format, so a stale or mixed-up response can never show 0x wallets on a Solana token
  const fits = R.chain === 'solana' ? isSol : isEvm;
  return (R.hRaw || []).filter(x => x && fits(String(x.address || ''))).map(x => {
    const t = [...(x.tags || []), ...(x.maker_token_tags || [])];
    const ts = +x.start_holding_at || 0;
    return {
      addr: x.address, bal: +x.balance || +x.amount_cur || 0, pct: (+x.amount_percentage || 0) * 100,
      infra: +x.addr_type === 1 || +x.addr_type === 2, exchange: x.exchange || '',
      fresh: t.includes('fresh_wallet') || x.is_new === true, transferIn: x.transfer_in === true || t.includes('transfer_in'),
      sniper: t.includes('sniper') || (!!launch && !!ts && ts - launch <= 30), bundler: t.includes('bundler'), rat: t.includes('rat_trader'),
      sold: +x.sell_amount_percentage > 0.02, devSide: t.includes('creator') || t.includes('dev_team') || same(x.address, gi.dev?.creator_address),
      kol: t.includes('kol') || t.includes('renowned'), smart: t.includes('smart_degen') || t.includes('pump_smart'),
      funder: x.native_transfer?.from_address || '', fundName: x.native_transfer?.name || '',
      out: x.token_transfer_out?.address || '', buyUsd: +x.history_bought_cost || 0, ts,
      label: x.twitter_username ? '@' + x.twitter_username : (x.name || (x.exchange || '')),
      // extras for the per-wallet x-ray
      freshTag: t.includes('fresh_wallet'), created: +x.created_at || 0, sol: x.native_balance != null && x.native_balance !== '' ? +x.native_balance / (R.chain === 'solana' ? 1e9 : 1e18) : null,
      fundAmt: +x.native_transfer?.amount || 0, fundTs: +x.native_transfer?.timestamp || 0, tIn: x.token_transfer_in?.address || '',
      buyN: +x.buy_tx_count_cur || 0, sellN: +x.sell_tx_count_cur || 0, soldPct: +x.sell_amount_percentage || 0, profit: x.profit != null ? +x.profit : null,
      netUsd: +x.netflow_usd || 0, avgCost: +x.avg_cost || 0, lastTs: +x.last_active_timestamp || 0, rawTags: t, susp: x.is_suspicious === true,
    };
  });
}
function kolMap(R) {
  const k = {};
  (R.kolH || []).forEach(x => { if (x.address) k[x.address] = x.twitter_username ? '@' + x.twitter_username : (x.name || 'KOL'); });
  Object.entries(S.feedKols || {}).forEach(([a, n]) => k[a] = k[a] || n);
  S.kols.forEach(x => k[x.addr] = k[x.addr] || x.name);
  (R.hRaw || []).forEach(x => { const t = x.tags || []; if (t.includes('kol') || t.includes('renowned')) k[x.address] = k[x.address] || (x.twitter_username ? '@' + x.twitter_username : 'KOL'); });
  return k;
}
function runEngine(R) {
  if (!R.hRaw?.length) return;
  const gi = R.gi || {};
  R.hs = R.hs || normHolders(R);
  R.chains = R.chains || {};
  R.cexFunded = R.cexFunded || {};
  for (const h of R.hs) {
    if (!R.chains[h.addr]) R.chains[h.addr] = h.funder ? [h.funder] : [];
    if (h.funder && h.fundName && CEX_RE.test(h.fundName)) R.cexFunded[h.funder] = true;
  }
  // token-side reserve across all pools: half the USD liquidity / price (works for DLMM, CLMM too; sellers route through aggregators so sum all pools)
  const priceNow = +R.P?.priceUsd || +gi.price?.price || 0;
  const liqAll = (R.pairs || []).filter(p => (p.liquidity?.usd || 0) > 1000).reduce((s, p) => s + p.liquidity.usd, 0) || +gi.liquidity || 0;
  const reserve = priceNow && liqAll ? liqAll / 2 / priceNow : (+R.P?.liquidity?.base || +gi.pool?.base_reserve || 0);
  R.an = SoiEngine.analyze(R.hs.map(h => ({ ...h })), {
    supply: +gi.total_supply || +gi.circulating_supply || +R.gp?.total_supply || 0, reserve, liqUsd: liqAll || null,
    launchTs: R.launchTs, creator: gi.dev?.creator_address || '', chains: R.chains, cexFunded: R.cexFunded, kols: kolMap(R),
    holderCount: +gi.holder_count || null,
  });
  R.fx = SoiFx.analyze({
    ca: R.ca, hs: R.hs, an: R.an, creator: gi.dev?.creator_address || '', launchTs: R.launchTs, chains: R.chains, cexFunded: R.cexFunded,
    kols: kolMap(R), ws: R.ws || {}, acct: R.acct || {}, devToks: R.dev?.tokens, devSells: R.devSells, devAct: R.devAct,
    traders: R.traders || null, devHoldRate: gi.stat?.creator_hold_rate != null ? +gi.stat.creator_hold_rate : null, vol24: +R.P?.volume?.h24 || null,
  });
}
/* trace funding hops 2–3 for the most important funders (3 rate limit points each) */
async function traceFunders(R, draw) {
  if (!R.an) return;
  const ex = window.SOI_EXCHANGES || {}, g = GC[R.chain], my = R.my;
  const creator = R.gi?.dev?.creator_address;
  const weight = new Map();
  for (const h of R.an.H) if (h.funder && !ex[h.funder] && !R.cexFunded[h.funder]) weight.set(h.funder, (weight.get(h.funder) || 0) + h.bal);
  const hop1 = [...weight.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]).slice(0, 7);
  if (creator && !hop1.includes(creator)) hop1.unshift(creator);
  const parentOf = {};
  R.traceStep = `Tracing funding: 0/${hop1.length} wallets`; draw();
  let i = 0;
  await Promise.all(hop1.map(f => gm('/v1/user/wallet_stats', { chain: g, wallet_address: f, period: '7d' }).then(d => {
    const w = Array.isArray(d) ? d[0] : d, c = w?.common || {};
    if (w) (R.ws = R.ws || {})[f] = w;
    if (c.fund_from && CEX_RE.test(c.fund_from)) R.cexFunded[c.fund_from_address || f + ':cex'] = true;
    else if (c.fund_from_address) parentOf[f] = c.fund_from_address;
    if (c.twitter_username) (S.feedKols = S.feedKols || {})[f] = S.feedKols[f] || '@' + c.twitter_username;
  }, () => {}).then(() => { if (my === scanId) { R.traceStep = `Tracing funding: ${++i}/${hop1.length} wallets`; draw(); } })));
  // attach hop 2 to the chain, plus the dev’s hop 2
  for (const k in R.chains) { const c = R.chains[k]; if (c[0] && parentOf[c[0]] && c.length === 1) c.push(parentOf[c[0]]); }
  if (creator) R.chains[creator] = [parentOf[creator]].filter(Boolean);
  // hop 3: only for shared hop-2 wallets (where farms like to hide)
  const cnt = {};
  Object.values(R.chains).forEach(c => { if (c[1] && !ex[c[1]]) cnt[c[1]] = (cnt[c[1]] || 0) + 1; });
  const hop2 = Object.entries(cnt).filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).map(e => e[0]).slice(0, 3);
  const p2 = {};
  await Promise.all(hop2.map(f => gm('/v1/user/wallet_stats', { chain: g, wallet_address: f, period: '7d' }).then(d => {
    const c = (Array.isArray(d) ? d[0] : d)?.common || {};
    if (c.fund_from_address && !(c.fund_from && CEX_RE.test(c.fund_from))) p2[f] = c.fund_from_address;
  }, () => {})));
  for (const k in R.chains) { const c = R.chains[k]; if (c[1] && p2[c[1]] && c.length === 2) c.push(p2[c[1]]); }
  R.traceStep = '';
}
function recordKolHits(R) {
  const sym = R.P?.baseToken?.symbol || R.gi?.symbol || short(R.ca);
  (R.hs || []).forEach(h => {
    const k = S.kols.find(x => same(x.addr, h.addr)); if (!k) return;
    const arr = S.hits[k.addr] = S.hits[k.addr] || [];
    if (!arr.some(y => y.ca === R.ca)) arr.unshift({ ca: R.ca, sym, t: Date.now() });
    arr.length = Math.min(arr.length, 30);
  });
  sv('soi.hits', S.hits); renderKols();
}

/* ---------- render ---------- */
function tokenMeta(R) {
  const P = R.P || {}, gi = R.gi || {}, b = P.baseToken || {};
  return { sym: b.symbol || gi.symbol || '?', name: b.name || gi.name || '', img: P.info?.imageUrl || gi.logo || R.gt?.image_url || R.rc?.fileMeta?.image || '' };
}
function renderReport(R) {
  const P = R.P || {}, gi = R.gi || {}, ca = R.ca, m = tokenMeta(R);
  const V = SoiVerdict.verdict(R); R.V = V;
  const pr = gi.price || {};
  const priceNow = +P.priceUsd || +pr.price;
  const mc = P.marketCap || P.fdv || (priceNow && gi.circulating_supply ? priceNow * +gi.circulating_supply : null);
  const liq = P.liquidity?.usd ?? (+gi.liquidity || null);
  const loading = !R.done;
  const watched = WL.has(ca);
  const gmUrl = `https://gmgn.ai/${GC[R.chain]}/token/${ca}`;
  const chg = k => P.priceChange?.[k] ?? (pr['price_' + { m5: '5m', h1: '1h', h6: '6h', h24: '24h' }[k]] ? (priceNow / +pr['price_' + { m5: '5m', h1: '1h', h6: '6h', h24: '24h' }[k]] - 1) * 100 : NaN);
  const ath = +gi.ath_price;

  $('#repIn').innerHTML = `
  <div class="vcard lvl-${V.level}">
    <div class="vtok">
      ${tokLogo(R.chain, ca, m.img, m.sym, 'ph', false)}
      <div><h2>${esc(m.sym)}<small>${esc(m.name)}</small></h2>
        <div class="addr"><span class="ch ${esc(R.chain)}">${esc(CH[R.chain])}</span><button type="button" data-copy="${esc(ca)}" title="Copy CA">${esc(short(ca))}</button>${gi.launchpad_platform ? `<span class="pill">${esc(gi.launchpad_platform)}</span>` : ''}<span class="mute">${age((+gi.open_timestamp || +gi.creation_timestamp) * 1000 || P.pairCreatedAt)}</span></div>
        <div class="vstats">
          <div><small>Price</small><b>${price(priceNow)}</b></div>
          <div><small>MCap</small><b>${usd(mc)}</b></div>
          <div><small>Liquidity</small><b>${usd(liq)}</b></div>
          <div><small>Holder</small><b>${contractFacts(R).holders ? Math.round(contractFacts(R).holders).toLocaleString('en') : '<span class="mute">–</span>'}</b></div>
          <div><small>1h · 24h</small><b>${pct(chg('h1'))} ${pct(chg('h24'))}</b></div>
          ${ath ? `<div><small>From ATH</small><b>${pct((priceNow / ath - 1) * 100)}</b></div>` : `<div><small>Vol 24h</small><b>${usd(P.volume?.h24)}</b></div>`}
        </div>
      </div>
    </div>
    <div class="vmain">
      <div class="vring"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="10"/><circle cx="60" cy="60" r="52" fill="none" stroke="${LVL[V.level]}" stroke-width="10" stroke-linecap="round" stroke-dasharray="326.7" stroke-dashoffset="${(326.7 * (1 - V.score / 100)).toFixed(1)}" transform="rotate(-90 60 60)"/></svg><b class="sc">${V.score}</b><small>/100</small></div>
      <div class="vtxt"><span class="vlvl">${V.title}</span><p>${V.action}</p>
        <ol class="reasons">${V.reasons.map(r => `<li class="${r.good ? 'g' : r.sev >= 50 ? 'b' : 'w'}">${esc(r.t)}</li>`).join('')}</ol>
        ${loading ? `<p class="load small">${esc(R.traceStep || 'Loading more data, the verdict may still change')}</p>` : ''}
      </div>
    </div>
    <div class="vact">
      <a class="btn primary big" href="${esc(gmUrl)}" target="_blank" rel="noopener">Ape it</a>
      <button type="button" class="btn" id="wlBtn">${watched ? '★ Watching' : '☆ Watch'}</button>
      <button type="button" class="btn" id="shareBtn">Share card</button>
      <a class="btn" href="${esc(P.url || `https://dexscreener.com/${R.chain}/${ca}`)}" target="_blank" rel="noopener">Chart</a>
      <button type="button" class="btn" data-copy="${esc(location.href.split('#')[0] + '#' + ca)}">Copy link</button>
    </div>
    ${campStrip(R)}
  </div>
  ${quickAnswers(R)}
  ${dataHealth(R)}
  ${repTabs(R)}
  <div class="rgrid" data-tab="${esc(R.tab || 'hold')}">
    ${tp('hold', cardWallets(R))}
    ${tp('hold', cardHolders(R))}
    ${tp('hold', cardOps(R))}
    ${tp('dev', cardDev(R, V))}
    ${tp('dev', cardSuspects(R))}
    ${tp('trade', cardBehavior(R))}
    ${tp('trade', cardMarket(R, priceNow))}
    ${tp('kol', cardKol(R, V))}
    ${tp('safe', cardContract(R, V))}
    ${tp('soc', cardSocial(R, V, m))}
  </div>`;
  $('#wlBtn').onclick = () => { WL.toggle(R); renderReport(R); };
  $('#shareBtn').onclick = () => openShare(R);
  if (!R._shown) { R._shown = true; $$('#repIn .vcard,#repIn .card').forEach((el, i) => { el.classList.add('in-up'); el.style.animationDelay = Math.min(i * .06, .4) + 's'; }); }
  const tb = $('#rtabs'); if (tb) tb.onclick = e => { const b = e.target.closest('button[data-tab]'); if (!b) return; R.tab = b.dataset.tab; renderReport(R); };
  if ($('#bub') && $('#bub').offsetParent) drawBub(R);
  const hf = $('#hwf'); if (hf) hf.onclick = e => { const b = e.target.closest('button[data-c]'); if (!b) return; R.hwf = b.dataset.c; renderReport(R); };
}
/* report tabs + the 4 quick answers + data health strip */
const TABS = [['hold', 'Holders'], ['dev', 'Dev'], ['trade', 'Trading'], ['kol', 'KOLs'], ['safe', 'Safety'], ['soc', 'Social'], ['all', 'Show all']];
const tp = (t, html) => html ? `<div class="tp" data-t="${t}">${html}</div>` : '';
function repTabs(R) {
  const cur = R.tab || 'hold';
  return `<div class="rtabs" id="rtabs" role="tablist">${TABS.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === cur}" class="${k === cur ? 'on' : ''}">${t}</button>`).join('')}</div>`;
}
function qa(title, head, sub, lv) {
  return `<div class="qa lv-${lv}"><div class="qat">${title}</div><div class="qab"><b>${head}</b><span>${sub}</span></div></div>`;
}
function quickAnswers(R) {
  const cf = contractFacts(R), fx = R.fx, wait = '<span class="load"></span>';
  const onoff = v => v === undefined ? '?' : v ? 'revoked' : 'ON';
  // 1. rugged yet?
  let r;
  if (R.rc?.rugged) r = qa('Rugged yet?', 'RUGGED', 'Flagged as rugged onchain', 'b');
  else if (cf.mint === undefined && cf.freeze === undefined && !cf.lp) r = qa('Rugged yet?', wait, 'Reading the contract', 'n');
  else {
    const bad = cf.mint === false || cf.freeze === false, lpTxt = cf.lp === 'burn' ? 'LP burned' : cf.lp === 'lock' ? 'LP locked' : cf.lp === 'none' ? 'LP not locked' : 'LP ?';
    r = qa('Rugged yet?', bad ? 'RISKY' : 'NOT YET', `Mint ${onoff(cf.mint)} · Freeze ${onoff(cf.freeze)} · ${lpTxt}`, bad || cf.lp === 'none' ? 'w' : 'g');
  }
  // 2. who holds it?
  let h;
  if (!fx) h = qa('Who holds it?', wait, 'Linking holder wallets', 'n');
  else {
    const real = fx.sum?.real || 0;
    h = qa('Who holds it?', `DEV CAMP ${fx.camp < 0.05 ? '0%' : pp(fx.camp)}`, `Real holders ${pp(real)} of supply`, fx.camp >= 30 ? 'b' : fx.camp >= 15 ? 'w' : 'g');
  }
  // 3. KOLs in?
  let k;
  const L = R.kolH;
  const kh = kolHolders(R);
  if ((L === undefined || L === null) && kh) k = kh.length
    ? qa('KOLs in?', `${kh.length} IN TOP 100`, esc(kh.slice(0, 2).map(x => `${x.n} ${pp(x.p)}`).join(' · ')), 'g')
    : qa('KOLs in?', 'NONE IN TOP 100', 'No known KOL wallet in the top holders', 'n');
  else if (L === undefined || L === null) k = qa('KOLs in?', wait, 'Checking KOL wallets', 'n');
  else if (!L.length) k = qa('KOLs in?', 'NONE YET', 'No known KOL wallet traded it', 'n');
  else {
    const hold = L.filter(x => +x.balance > 0).length, top = L.slice().sort((a, b) => (+b.usd_value || 0) - (+a.usd_value || 0))[0];
    const nm = top.twitter_username ? '@' + top.twitter_username : (top.name || 'a KOL');
    k = qa('KOLs in?', `${hold} IN · ${L.length - hold} OUT`, `Biggest bag: ${esc(nm)}`, hold ? 'g' : 'w');
  }
  // 4. narrative?
  let n;
  const x = R.xn, info = R.P?.info || {}, lk = R.gi?.link || {};
  const soc = [...new Set([...(info.socials || []).map(s => s.type === 'twitter' ? 'X' : s.type === 'telegram' ? 'TG' : s.type), (info.websites || []).length ? 'Web' : '', lk.twitter_username ? 'X' : '', lk.telegram ? 'TG' : '', lk.website ? 'Web' : ''].filter(Boolean))];
  if (x?.ok && (x.narrative?.length || x.summary)) n = qa('Narrative?', esc((x.narrative?.[0] || 'TALKED ABOUT').toUpperCase()), esc((x.summary || '').slice(0, 90)) + ((x.summary || '').length > 90 ? '…' : ''), 'n');
  else {
    const desc = String(R.gt?.description || lk.description || info.description || '').replace(/\s+/g, ' ').trim();
    const theme = narTheme(R, desc);
    n = qa('Narrative?', esc(theme || (soc.length ? soc.join(' · ') : 'NO SOCIALS')), desc ? esc(desc.slice(0, 90)) + (desc.length > 90 ? '…' : '') : soc.length ? 'Socials: ' + esc(soc.join(' · ')) : 'No X, Telegram or website linked', soc.length || desc ? 'n' : 'w');
  }
  return `<div class="qgrid">${r}${h}${k}${n}</div>`;
}
/* known KOL wallets sitting in the holder list (works even when the KOL feed is down) */
let KOLMAP = null;
function kolMap() {
  if (KOLMAP) return KOLMAP;
  const m = {};
  (window.SOI_VERIFIED || []).forEach(x => { if (x.a) m[x.a] = x.n; });
  ((typeof TOP !== 'undefined' && TOP.server) || []).forEach(r => (r.wallets || [r.addr]).forEach(a => { if (a) m[a] = r.name; }));
  (S.kols || []).forEach(k => { if (k.addr) m[k.addr] = k.name; });
  if (typeof TOP !== 'undefined' && TOP.server) KOLMAP = m;
  return m;
}
function kolHolders(R) {
  const hs = R.hs || (R.hRaw?.length ? normHolders(R) : null);
  if (!hs) return null;
  const m = kolMap();
  return hs.filter(h => m[h.addr]).map(h => ({ n: m[h.addr], p: h.pct, a: h.addr })).sort((a, b) => b.p - a.p);
}
/* a one-word theme for the narrative box, from the token's name and pitch */
const NAR_THEMES = [['AI MEME', /\b(ai|agent|gpt|llm|neural|bot)\b/i], ['DOG MEME', /\b(dog|doge|shib|inu|puppy|pup)\b/i], ['CAT MEME', /\b(cat|kitty|meow|nyan)\b/i], ['FROG MEME', /\b(frog|pepe)\b/i], ['POLITICS MEME', /\b(trump|maga|elon|president|vote)\b/i], ['CHINESE MEME', /[\u4e00-\u9fff]/], ['GAMING', /\b(game|gaming|play)\b/i], ['RWA', /\b(rwa|stock|gold|real.world)\b/i], ['CULT / COMMUNITY', /\b(cult|community|cto)\b/i]];
function narTheme(R, desc) {
  const m = tokenMeta(R), t = `${m.sym} ${m.name} ${desc}`;
  const hit = NAR_THEMES.find(([, re]) => re.test(t));
  return hit ? hit[0] : '';
}
function dataHealth(R) {
  const st = (ok, wait) => ok ? 'ok' : wait ? 'wait' : 'na';
  const items = [
    ['Holders', st(R.hRaw?.length && !R.hFallback, R.hRaw === undefined || R.hFallback && !R.gaveUp)],
    ['Contract', st(R.sec || R.rc || R.gp, R.sec === undefined && R.rc === undefined)],
    ['KOL flow', st(R.kolH != null, !R.gaveUp)],
    ['Dev history', st(R.dev != null || !R.gi?.dev?.creator_address && R.gi, !R.gaveUp)],
    ['Wallet links', st(R.fx, !R.gaveUp)],
  ];
  const pc = scanPct(R);
  return `<div class="health"><b>Data health</b>${items.map(([t, s]) => `<span class="h-${s}"><i></i>${t}</span>`).join('')}<em>${R.done && !gmMissing(R) || R.gaveUp ? 'scan done' : `<span class="load">deep scan ${pc}%</span>`}</em></div>`;
}
const dash = v => v === undefined ? '<span class="load"></span>' : '<span class="mute">Unknown</span>';
const val = (v, unit = '') => v === undefined || v === null || v === '' ? '<span class="mute">Unknown</span>' : num(+v, 0) + unit;
function gmWait(R, what) {
  if (R.gaveUp) return `<div class="empty">Not enough onchain data on this token yet.</div>`;
  return `<p class="load">Loading ${what} · ${scanPct(R)}%</p>`;
}
/* how much of the scan has landed, 0–99 while anything is still coming in */
function scanPct(R) {
  const parts = [R.P !== undefined, R.gi != null, R.sec != null, !!(R.hRaw?.length && !R.hFallback), R.kolH != null, R.traders != null,
    !R.gi?.dev?.creator_address || R.dev != null, R.devAct != null, R.rc !== undefined, R.gp !== undefined, R.deep === true];
  let p = parts.filter(Boolean).length / parts.length;
  if (R.rpcN) p = Math.max(p, 0.35 + 0.3 * (R.rpcStep || 0) / R.rpcN);
  return Math.max(5, Math.min(99, Math.round(p * 100)));
}
const checksFor = (V, area) => V.all.filter(s => s.area === area).sort((a, b) => (b.sev || 0) - (a.sev || 0)).map(s => `<li class="${s.good ? 'g' : s.sev >= 50 ? 'b' : 'w'}">${esc(s.t)}</li>`).join('');

function cardMarket(R, priceNow) {
  const pr = R.gi?.price, P = R.P || {};
  const tfs = [['5m', 'm5', '5m'], ['1h', 'h1', '1h'], ['6h', 'h6', '6h'], ['24h', 'h24', '24h']];
  const rows = tfs.map(([g, d, lab]) => {
    const b = pr ? +pr['buy_volume_' + g] : NaN, s = pr ? +pr['sell_volume_' + g] : NaN;
    const bu = pr ? +pr['buys_' + g] : P.txns?.[d]?.buys, se = pr ? +pr['sells_' + g] : P.txns?.[d]?.sells;
    const ch = P.priceChange?.[d] ?? (pr && +pr['price_' + g] ? (priceNow / +pr['price_' + g] - 1) * 100 : NaN);
    const tot = (b || 0) + (s || 0), bw = tot ? b / tot * 100 : 50;
    return `<div class="pres"><span>${lab}</span><b>${pct(ch)}</b><i title="Buys ${usd(b)} · Sells ${usd(s)}"><em style="width:${bw.toFixed(0)}%"></em></i><small><span class="up">${num(bu || 0, 0)} buys ${isFinite(b) ? usd(b) : ''}</span> · <span class="dn">${num(se || 0, 0)} sells ${isFinite(s) ? usd(s) : ''}</span></small></div>`;
  }).join('');
  const pool = R.gi?.pool;
  return `<div class="card" id="s-mk"><h3><span class="dot" style="background:var(--blue)"></span>Trading</h3>
    <div class="presl">${rows}</div>
    ${radarBlock(R.P)}
    ${pool ? `<p class="mute small">Pool ${esc(R.gi.pool?.exchange || P.dexId || '')} · starting liquidity ${usd(pool.initial_liquidity)} · now ${usd(pool.liquidity)}${R.gi.ath_price ? ` · ATH ${price(R.gi.ath_price)}` : ''}</p>` : ''}</div>`;
}
function cardContract(R, V) {
  const F = contractFacts(R), s = R.sec || {}, gp = R.gp || {}, wait = (R.sec === undefined || R.rpc === undefined || R.gp === undefined) && !R.done;
  const yn = (v, y, n) => v === true ? y : v === false ? n : (wait ? '<span class="load"></span>' : '<span class="mute">Unknown</span>');
  const tax = v => v === undefined ? (wait ? '<span class="load"></span>' : '<span class="mute">?</span>') : pc(v);
  const facts = R.chain === 'solana'
    ? [['Mint authority', yn(F.mint, 'Revoked', '<span class="dn">Active</span>')], ['Freeze authority', yn(F.freeze, 'Revoked', '<span class="dn">Active</span>')]]
    : [['Honeypot', yn(s.honeypot !== undefined ? +s.honeypot === 1 : gp.is_honeypot !== undefined ? +gp.is_honeypot === 1 : undefined, '<span class="dn">Yes</span>', 'No')], ['Source verified', yn(s.open_source !== undefined ? +s.open_source === 1 : gp.is_open_source !== undefined ? +gp.is_open_source === 1 : undefined, 'Yes', '<span class="dn">No</span>')]];
  facts.push(['LP', F.lp === 'burn' ? (F.lpSrc === 'RugCheck' ? 'Locked/burned' : 'Burned') + (F.lockPct ? ` ${pc(F.lockPct)}` : '') : F.lp === 'lock' ? `Locked ${pc(F.lockPct)}` : F.lp === 'none' ? '<span class="dn">Not locked</span>' : (wait ? '<span class="load"></span>' : '<span class="mute">Unknown</span>')], ['Buy / sell tax', `${tax(F.buyTax)} / ${tax(F.sellTax)}`]);
  if (F.holders) facts.push(['Holder' + (F.holdersSrc ? ` (${F.holdersSrc})` : ''), Math.round(F.holders).toLocaleString('en')]);
  if (R.rpc?.supply) facts.push(['Total supply', num(R.rpc.supply, 2)]);
  return `<div class="card" id="s-ct"><h3><span class="dot" style="background:var(--grn)"></span>Contract</h3>
    <div class="facts">${facts.map(f => `<div><small>${f[0]}</small><b>${f[1]}</b></div>`).join('')}</div>
    <ul class="checks">${checksFor(V, 'contract') || (wait ? '<li class="n load">Scanning the contract</li>' : '<li class="n">No security data yet</li>')}${checksFor(V, 'market')}</ul>
    ${F.src ? `<p class="note">Source: ${F.src}.${R.rc?.graphInsidersDetected ? ` RugCheck spotted ${num(R.rc.graphInsidersDetected, 0)} insider wallets in this token’s network.` : ''}</p>` : ''}</div>`;
}
function cardHolders(R) {
  const has = R.hRaw?.length || R.gp?.holders?.length;
  const st = R.gi?.stat || {}, ws = R.gi?.wallet_tags_stat || {};
  return `<div class="card wide2" id="s-hd"><h3><span class="dot" style="background:var(--pink)"></span>Bubble map holder</h3>
    ${R.gi ? `<div class="tags"><span class="tag">${num(ws.smart_wallets || 0, 0)} smart money</span><span class="tag hot">${num(ws.renowned_wallets || 0, 0)} KOL</span><span class="tag">${num(ws.sniper_wallets || 0, 0)} sniper</span><span class="tag">${num(ws.bundler_wallets || 0, 0)} bundler</span><span class="tag">${num(ws.rat_trader_wallets || 0, 0)} insider</span><span class="tag">${num(ws.fresh_wallets || 0, 0)} fresh wallets</span><span class="tag">Top 10 hold ${pc(+st.top_10_holder_rate)}</span></div>` : ''}
    ${has ? `<div class="bubbar"><button type="button" class="tag" id="bubInfra" hidden></button></div><div class="bubwrap"><svg id="bub" role="img" aria-label="Bubble map top holder"></svg><div class="hl" id="hl"></div></div>
      <div class="legend">${Object.values(KIND).map(k => `<span><i style="background:${k[0]}"></i>${k[1]}</span>`).join('')}</div>
      <p class="note">Each dashed ring is a wallet cluster run by the same player (shared funding, token transfers, or same-second buys). Tap a bubble to copy the wallet.</p>`
      : R.hRaw === undefined ? '<p class="load">Pulling the top 100 holders</p>' : '<div class="empty">Couldn’t get holders for this token yet.</div>'}
  </div>`;
}
function cardOps(R) {
  const an = R.an;
  if (!an) return R.hRaw === undefined ? '' : '';
  const big = an.ops[0], multi = an.ops.filter(o => o.wallets.length > 1), bv = BANDVN[an.band] || BANDVN.RISKY, imp = an.head.impact, side = an.side || [];
  const col = k => { const v = an.parts[k] / an.C.WEIGHTS[k]; return v >= .7 ? 'var(--grn)' : v >= .35 ? 'var(--yel)' : 'var(--red)'; };
  return `<div class="card full opc"><h3><span class="dot" style="background:var(--ink)"></span>Who’s really holding the bag <span class="bandp" style="background:${bv[1]}">${bv[0]}${an.score != null ? ' · ' + an.score + '/100' : ''}</span></h3>
  <p class="big">Top ${an.H.length} wallets are really <em>${an.ops.length} ${an.ops.length === 1 ? 'player' : 'players'}</em>. Biggest crew sits on ${((big?.share || 0) * 100).toFixed(1)}% of supply${imp != null ? `. If they dump it all, chart nukes <em>${(imp * 100).toFixed(0)}%</em>` : ''}.</p>
  <div class="og">
    <div><p class="mute small">Holder score, higher = safer</p><div class="bars">${Object.keys(an.C.WEIGHTS).map(k => `<div><span>${PARTVN[k]}</span><b>${an.parts[k]}/${an.C.WEIGHTS[k]}</b><i><b style="width:${(an.parts[k] / an.C.WEIGHTS[k] * 100).toFixed(0)}%;background:${col(k)}"></b></i></div>`).join('')}</div></div>
    <div style="display:grid;gap:12px;align-content:start">
      <ul class="checks">${an.gates.length ? an.gates.map(g => `<li class="${g.hard ? 'b' : 'w'}">${esc(g.t)}</li>`).join('') : '<li class="g">No red flags tripped. Looks organic</li>'}</ul>
      ${an.rug ? `<div class="rug"><small>If every sus wallet dumps at once</small><br><b>Price nukes ${(an.rug.drop * 100).toFixed(0)}%</b><br><small>${an.rug.parts.map(p => `${RUGVN[p.kind]} ${(p.share * 100).toFixed(1)}%`).join(' · ')}</small></div>` : ''}
      ${side.length ? lockBox(`<div><b style="color:var(--pink)">KOL side wallets</b>${side.map(x => `<div class="kolrow" style="margin-top:6px"><b>${esc(short(x.addr))}</b><span>${esc(x.kol)}</span><small>funded by ${esc(x.kol)}${x.hop > 1 ? ` via ${x.hop - 1} hop wallets` : ' directly'}</small></div>`).join('')}</div>`, `${side.length} KOL side wallets holding`, 'See which KOLs are hiding behind alt wallets') : ''}
      ${an.devLinked.length ? `<p class="small"><b>${an.devLinked.length} wallets</b> in the top were funded from the dev side.</p>` : ''}
    </div>
    <div><p class="mute small">${multi.length ? `${multi.length} linked wallet crews. Tap one to light it up on the bubble map.` : 'No linked wallet crews in the top. Looks organic.'}</p>
      ${(h => multi.length ? lockBox(h, `${multi.length} linked wallet clusters`, 'Every cluster, why it was grouped, highlighted on the bubble map') : h)(`<div class="oplist">${multi.slice(0, 7).map((o, i) => `<button type="button" class="op" data-op="${o.rank}"><span class="sw" style="background:${OPC[i % OPC.length]}"></span><b>Cluster ${i + 1} · ${o.wallets.length} wallets</b><b>${(o.share * 100).toFixed(1)}%</b><small>${o.why.map(w => WHY[w] || w).join(', ')}${o.level === 'pack' ? ' (behavioral signal, counted at 60%)' : ''}</small></button>`).join('')}</div>`)}</div>
  </div>
  <p class="note">Wallets are clustered by funding chains up to 3 hops (CEXes skipped), direct token transfers and same-second buy packs. Dump impact uses an x·y=k pool: 1 − (R/(R+q))². Scoring ideas from crawlscan and aiagentzoo.</p></div>`;
}
/* ---------- onchain read: dev camp strip, dev wallet, dev alts, every holder, behavior ---------- */
const dur = s => s == null || !isFinite(s) ? '–' : s < 90 ? Math.max(0, Math.round(s)) + 's' : s < 5400 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + 'h' : Math.round(s / 86400) + ' days';
const pp = v => v == null || !isFinite(v) ? '–' : (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + '%';
const clsChip = c => { const k = SoiFx.CLS[c] || SoiFx.CLS.real; return `<span class="cls" style="--c:${k[1]}">${k[0]}</span>`; };
const wLink = (R, a) => `<a href="${expAddr(R.chain, esc(a))}" title="Open on ${expName(R.chain)}" target="_blank" rel="noopener">${esc(short(a))}</a>`;
const exName = a => (window.SOI_EXCHANGES || {})[a];

function campStrip(R) {
  const fx = R.fx;
  if (!fx) return R.hRaw === undefined || R.gi === undefined ? '<div class="camp"><p class="load">Reading every holder wallet to find the dev camp</p></div>' : '';
  const order = ['dev', 'devside', 'bundle', 'sniper', 'fresh', 'bot', 'kol', 'smart', 'real', 'cex', 'pool'];
  const segs = order.filter(k => (fx.sum[k] || 0) > 0.05).map(k => [k, fx.sum[k]]);
  const rest = Math.max(0, 100 - fx.covered);
  const lvl = fx.camp >= 30 ? 'b' : fx.camp >= 15 ? 'w' : 'g';
  return `<div class="camp lv-${lvl}">
    <div class="camph"><div><small>Dev camp holds</small><b>${pp(fx.camp)}</b><span>of supply</span></div>
      <p>${(p => p.length ? 'That’s ' + p.join(', ') + '. ' : 'No meaningful dev wallet, dev alts or bundles in the top 100. ')([fx.campParts.dev > 0.005 && `dev wallet ${pp(fx.campParts.dev)}`, fx.suspects.length && `${fx.suspects.length} dev alts ${pp(fx.campParts.devside)}`, fx.cnt.bundle && `${fx.cnt.bundle} bundle wallets ${pp(fx.campParts.bundle)}`].filter(Boolean))}Real holders (people, KOLs, smart money) hold <b>${pp(fx.real)}</b>${(fx.sum.sniper || 0) > 0.05 ? `, snipers still hold ${pp(fx.sum.sniper)}` : ''}.</p></div>
    <div class="cbar">${segs.map(([k, v]) => `<i style="width:${v}%;background:${SoiFx.CLS[k][1]}" title="${esc(SoiFx.CLS[k][0])} ${pp(v)}"></i>`).join('')}<i class="rest" style="width:${rest}%" title="Outside top 100 ${pp(rest)}"></i></div>
    <div class="clg">${segs.map(([k, v]) => `<span><i style="background:${SoiFx.CLS[k][1]}"></i>${SoiFx.CLS[k][0]} <b>${pp(v)}</b></span>`).join('')}<span><i class="rest"></i>Outside top 100 <b>${pp(rest)}</b></span></div>
    ${R.traceStep ? `<p class="load small">${esc(R.traceStep)}</p>` : ''}
  </div>`;
}

function cardDev(R, V) {
  const gi = R.gi || {}, dv = gi.dev || {}, st = gi.stat || {}, D = R.dev, fx = R.fx, d = fx?.dev, h = fx?.devHist;
  if (!R.gi) {
    const rc = R.rc, sup = +rc?.token?.supply || 0, held = rc && sup ? +rc.creatorBalance / sup : NaN;
    return `<div class="card wide2" id="s-dv"><h3><span class="dot" style="background:var(--yel)"></span>Dev wallet</h3>
      ${rc?.creator ? `<div class="addr"><button type="button" data-copy="${esc(rc.creator)}">${esc(short(rc.creator))}</button><a class="pill" href="${expAddr('solana', esc(rc.creator))}" target="_blank" rel="noopener">View wallet</a></div>
      <div class="facts"><div><small>Dev still holds (RugCheck)</small><b>${isFinite(held) ? pc(held, 2) : '<span class="mute">Unknown</span>'}</b></div><div><small>Platform</small><b>${esc(rc.launchpad?.name || rc.deployPlatform || 'Unknown')}</b></div></div>` : ''}
      ${gmWait(R, 'dev wallet history')}</div>`;
  }
  const created = D && (D.inner_count != null || D.open_count != null) ? (+D.inner_count || 0) + (+D.open_count || 0) : +st.creator_created_count;
  const opened = D?.open_count != null ? +D.open_count : dv.creator_open_count != null ? +dv.creator_open_count : NaN;
  const status = { creator_close: 'Sold everything', creator_hold: 'Still holding', hold: 'Still holding', sell: 'Sold' }[dv.creator_token_status] || '<span class="mute">Unknown</span>';
  // dev funding
  const chain = (d?.chain || []).filter(Boolean);
  const fundTxt = d?.fundFrom ? `<b>${esc(d.fundFrom)}</b> (CEX)` : chain.length ? chain.map((a, i) => `${i ? '← ' : ''}${exName(a) ? `<b>${esc(exName(a))}</b>` : wLink(R, a)}`).join(' ') : (R.traced ? '<span class="mute">Unknown</span>' : '<span class="load"></span>');
  // behavior on past tokens
  const lines = [];
  if (h) {
    if (!h.n) lines.push(['g', 'First token this wallet ever launched, no history to compare.']);
    else {
      if (h.old) lines.push([h.rugRate >= 0.6 ? 'b' : h.rugRate >= 0.3 ? 'w' : 'g', `${h.old} old tokens (1d+): ${h.dead} dead, ${h.drained} liquidity pulled`]);
      lines.push([h.opened / h.n < 0.1 && h.n >= 5 ? 'w' : 'g', `${h.opened}/${h.n} tokens migrated`]);
      if (h.sellsKnown) lines.push([h.quickDumps / h.sellsKnown >= 0.6 ? 'b' : 'w', `Dumped within the first hour on ${h.quickDumps}/${h.sellsKnown} tokens with sell data, fastest ${dur(h.fastest)} after launch`]);
      else if (h.sellsLoaded) lines.push(['g', 'No old-token dumps in the dev’s last 100 sells']);
      if (h.bundlerAvg != null) lines.push([h.bundlerAvg >= 0.3 ? 'b' : h.bundlerAvg >= 0.15 ? 'w' : 'g', `Average bundle rate on past tokens: ${pc(h.bundlerAvg)}`]);
      if (h.best) lines.push(['g', `Best token: ${esc(h.best.sym)} ATH ${usd(h.best.ath)}, now ${usd(h.best.mc)}`]);
    }
  }
  const here = [];
  if (d?.loaded) {
    here.push(d.bought ? `Bought ${num(d.bought, 0)} tokens at launch` : 'Didn’t buy this token');
    if (d.sold) here.push(`sold ${num(d.sold, 0)}${d.firstSellAfter != null ? `, first sell after ${dur(d.firstSellAfter)}` : ''}`);
    if (d.sentTo.length) here.push(`<b class="dn">moved ${num(d.sentAmt, 0)} tokens to ${d.sentTo.length} other wallets</b>`);
  }
  const rows = (h?.rows || []).map(t => `<tr data-ca="${esc(t.ca)}"><td><b>${esc(t.sym)}</b><br><small class="mute">${age(t.ts * 1000)} ago</small></td><td class="r">${usd(t.ath)}</td><td class="r">${usd(t.mc)}</td><td>${t.drained ? '<span class="cls" style="--c:var(--red)">LP pulled</span>' : t.dead ? '<span class="cls" style="--c:var(--red)">Dead</span>' : t.open ? '<span class="cls" style="--c:var(--grn)">Migrated</span>' : '<span class="cls" style="--c:var(--mute)">Curve</span>'}</td><td class="r">${t.bundler != null ? pc(t.bundler) : '–'}</td><td class="r">${t.sellAfter != null ? dur(t.sellAfter) : '<span class="mute">not seen</span>'}</td></tr>`).join('');
  const table = rows ? `<div class="tscroll"><table class="dtb"><thead><tr><th>Past token</th><th class="r">ATH</th><th class="r">Now</th><th>Outcome</th><th class="r">Bundle</th><th class="r">Dev sold after</th></tr></thead><tbody>${rows}</tbody></table></div>` : '';
  return `<div class="card wide2" id="s-dv"><h3><span class="dot" style="background:var(--yel)"></span>Dev wallet</h3>
    ${dv.creator_address ? `<div class="addr"><button type="button" data-copy="${esc(dv.creator_address)}">${esc(short(dv.creator_address))}</button><a class="pill" href="${expAddr(R.chain, esc(dv.creator_address))}" target="_blank" rel="noopener">View wallet</a></div>` : ''}
    <div class="facts f4">
      <div><small>Tokens launched</small><b>${isFinite(created) ? created : dash(R.dev)}</b></div>
      <div><small>Migrated</small><b>${isFinite(opened) ? opened : dash(R.dev)}${isFinite(opened) && created ? ` <span class="mute">(${pc(opened / created)})</span>` : ''}</b></div>
      <div><small>Dev still holds</small><b>${d?.holdPct != null ? pp(d.holdPct) : status}</b></div>
      <div><small>Dev wallet balance</small><b>${d?.sol != null ? num(d.sol, 2) + ' ' + (R.chain === 'solana' ? 'SOL' : 'native') : '<span class="mute">–</span>'}</b></div>
    </div>
    <p class="small"><b>Dev funded by:</b> ${fundTxt}${d?.fundAmt ? ` · got ${num(d.fundAmt, 2)} ${R.chain === 'solana' ? 'SOL' : ''}${d.fundTs ? ' ' + age(d.fundTs * 1000) + ' ago' : ''}` : ''}</p>
    ${here.length ? `<p class="small"><b>On this token:</b> ${here.join(', ')}.</p>` : d && !d.loaded ? '<p class="load small">Checking what the dev did with this token</p>' : ''}
    ${lines.length ? `<ul class="checks">${lines.map(l => `<li class="${l[0]}">${l[1]}</li>`).join('')}</ul>` : (D === undefined ? '<p class="load small">Reading every token this dev launched</p>' : '')}
    ${table ? lockBox(table, 'Every past token of this dev', 'ATH, now, LP pulled or not, bundle rate and how fast the dev dumped') : ''}
    <ul class="checks">${checksFor(V, 'dev')}</ul></div>`;
}

function cardSuspects(R) {
  const fx = R.fx;
  const head = `<h3><span class="dot" style="background:var(--red)"></span>Dev alts</h3>`;
  if (!fx) return `<div class="card" id="s-sus">${head}${R.hRaw === undefined ? '<p class="load">Pulling holders</p>' : gmWait(R, 'the holder list')}</div>`;
  const row = o => `<div class="sus"><div class="sush">${wLink(R, o.addr)}<b>${pp(o.pct)}</b>${clsChip(o.cls)}</div><ul>${o.why.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
  const S = fx.suspects, Wt = fx.watch.slice(0, 6);
  const FREE = 3;
  const body = S.length ? S.slice(0, FREE).map(row).join('') + (S.length > FREE ? lockBox(S.slice(FREE, FREE + 5).map(row).join(''), `${S.length - FREE} more dev alts`, 'Address, % held and the reason for each wallet') : '')
    : `<div class="empty">No wallet in the top 100 is clearly linked to the dev${R.traced ? '' : ' (still tracing funding, may change)'}.</div>`;
  return `<div class="card" id="s-sus">${head}
    <p class="small">A wallet counts as a dev alt only with onchain proof: got tokens from the dev, funded by the dev or the dev’s parent wallet, same cluster as a suspected wallet, or a launch bundle buy plus a fresh wallet or funding right before buying.</p>
    ${body}
    ${Wt.length ? `<p class="small" style="margin-top:6px"><b>Keep an eye on</b> (only 1 to 2 signs so far)</p>${(PLAN.isPro() ? Wt : Wt.slice(0, 2)).map(o => `<div class="kolrow"><b>${wLink(R, o.addr)}</b><span>${pp(o.pct)}</span><small>${esc(o.why.join(' · '))}</small></div>`).join('')}` : ''}
  </div>`;
}

function cardWallets(R) {
  const fx = R.fx;
  if (!fx) return '';
  const f = R.hwf || 'all';
  const list = fx.W.filter(o => f === 'all' ? o.cls !== 'pool' : o.cls === f);
  const pro = PLAN.isPro(), FREE = 15;
  const tr = (o, i) => {
    const hi = o.hist;
    const flags = o.why.filter(w => w !== 'Token creator wallet');
    return `<tr>
      <td class="rank">${i + 1}</td>
      <td>${wLink(R, o.addr)}${o.label ? `<br><small class="mute">${esc(o.label)}</small>` : ''}</td>
      <td class="r"><b>${pp(o.pct)}</b></td>
      <td>${clsChip(o.cls)}${o.watch ? ' <span class="cls" style="--c:var(--yel)">Sus</span>' : ''}</td>
      <td class="r">${o.age != null && o.age >= 0 ? dur(o.age) : '–'}</td>
      <td class="r">${o.sol != null ? num(o.sol, 2) : '–'}</td>
      <td>${o.fund ? `${o.fund.name ? esc(o.fund.name) : exName(o.fund.from) ? esc(exName(o.fund.from)) : wLink(R, o.fund.from)}${o.fund.amt ? ` <small class="mute">${num(o.fund.amt, 2)}</small>` : ''}` : '<span class="mute">–</span>'}</td>
      <td class="r">${R.hFallback ? '–' : `${o.buyN}/${o.sellN}`}</td>
      <td class="r">${R.hFallback ? '–' : o.soldPct > 0.005 ? pc(o.soldPct) : '0%'}</td>
      <td class="r">${o.profit != null ? `<span class="${o.profit >= 0 ? 'up' : 'dn'}">${o.profit >= 0 ? '+' : ''}${usd(o.profit)}</span>` : '–'}</td>
      <td class="r">${hi ? `${hi.tokens} tokens${hi.win != null ? ` · won ${pc(hi.win)}` : ''}${hi.made ? ` · <b class="dn">launched ${hi.made}</b>` : ''}` : '<span class="mute">–</span>'}</td>
      <td class="wrap small">${flags.length ? esc(flags.join(' · ')) : ''}</td></tr>`;
  };
  const rows = list.slice(0, pro ? 100 : FREE).map(tr).join('');
  const locked = !pro && list.length > FREE ? `<tr class="lockcta"><td colspan="12"><b>🔒 ${list.length - FREE} more wallets</b><br><small class="mute">X-ray all top 100 holders: wallet age, funding, 30d history and sus flags for each</small><br><button type="button" class="btn" data-upgrade style="margin-top:8px;border-color:var(--yel);background:var(--yel);color:#0a0c1b">Unlock Premium</button></td></tr>` : '';
  const chips = [['all', 'All'], ...['dev', 'devside', 'bundle', 'sniper', 'fresh', 'bot', 'kol', 'smart', 'real', 'cex', 'pool'].filter(k => fx.cnt[k]).map(k => [k, SoiFx.CLS[k][0]])];
  return `<div class="card full" id="s-hw"><h3><span class="dot" style="background:var(--blue)"></span>Every holder, x-rayed <span class="mute small" style="font-weight:600">top ${fx.W.length} wallets hold ${pp(fx.covered)} of supply</span></h3>
    <div class="seg sm" id="hwf">${chips.map(([k, t]) => `<button type="button" data-c="${k}" aria-pressed="${f === k}">${esc(t)}${k !== 'all' ? ` <small>${fx.cnt[k]} · ${pp(fx.sum[k])}</small>` : ''}</button>`).join('')}</div>
    <div class="tscroll"><table class="hwt"><thead><tr><th>#</th><th>Wallet</th><th class="r">Holds</th><th>Type</th><th class="r">Wallet age</th><th class="r">${R.chain === 'solana' ? 'SOL' : 'Balance'}</th><th>Funded by</th><th class="r">Buys/sells</th><th class="r">Sold</th><th class="r">PnL</th><th class="r">30d history</th><th>Signals</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="12" class="mute">No wallets in this group.</td></tr>'}${locked}</tbody></table></div>
    <p class="note">Wallet age is measured up to when it started holding. 30d history (tokens played, winrate, tokens launched) is fetched for big and flagged wallets, so it fills in gradually. Bundle, sniper and fresh tags come from onchain labels and buy timing.</p>
  </div>`;
}

function cardBehavior(R) {
  const fx = R.fx;
  if (!fx) return '';
  const pro = PLAN.isPro();
  const tw = fx.twins.slice(0, 4).map((g, i) => `<div class="kolrow"><b>Group ${i + 1} · ${g.ws.length} wallets${g.dev ? ' <span class="cls" style="--c:var(--red)">tied to dev camp</span>' : ''}</b><span>${pp(g.pct)}</span><small>Each wallet got about ${num(g.amt, 2)} ${R.chain === 'solana' ? 'SOL' : ''} within the same 30 min, ${age(g.ts * 1000)} ago</small></div>`).join('');
  const dp = fx.dumping.map(o => `<div class="kolrow"><b>${wLink(R, o.addr)} ${clsChip(o.cls)}</b><span>${pp(o.pct)}</span><small>${o.sellN} sells, dumped ${pc(o.soldPct)} of what they bought${o.lastTs ? `, last one ${age(o.lastTs * 1000)} ago` : ''}</small></div>`).join('');
  const w = fx.wash;
  const wsTxt = !w ? `<p class="load small">Loading top traders · ${scanPct(R)}%</p>`
    : w.n ? `<p class="big"><em>${pc(w.share)}</em> of top 100 trader volume looks like wash trading</p><p class="small">${w.n} wallets bought and sold about the same and kept nothing${w.sharedFunder ? `, ${w.sharedFunder} of them share funding` : ''}.</p>`
    : '<p class="small">Volume looks real. No top 100 trader is wash trading.</p>';
  const ds = (fx.dist || []).slice(0, 4).map(d => `<div class="kolrow"><b>${wLink(R, d.addr)}${d.dev ? ' <span class="cls" style="--c:var(--red)">dev side</span>' : d.cex ? ` <span class="cls" style="--c:var(--blue)">${d.name ? esc(d.name) : 'probably a CEX'}</span>` : d.prog ? ' <span class="cls" style="--c:var(--mute)">program account</span>' : ' <span class="cls" style="--c:var(--yel)">sus</span>'}</b><span>${pp(d.pct)}</span><small>Sent tokens to ${d.n} top 100 wallets${d.sol != null ? `, holds ${num(d.sol, 0)} SOL` : ''}${d.cex && !d.name ? '. Big balance, so most likely a CEX paying out withdrawals' : ''}</small></div>`).join('');
  const order = ['dev', 'devside', 'bundle', 'sniper', 'fresh', 'bot', 'kol', 'smart', 'real'];
  const noTrades = !!R.hFallback;          // holder list without per-wallet trades yet
  const fl = noTrades ? `<p class="load small">Loading wallet flows · ${scanPct(R)}%</p>` : order.filter(k => fx.cnt[k]).map(k => { const v = fx.flow[k] || 0; return `<div><span>${clsChip(k)} <small class="mute">${fx.cnt[k]}</small></span><b class="${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? 'Stacking +' : 'Dumping −'}${usd(Math.abs(v))}</b></div>`; }).join('');
  // who is actually printing on this token, and who is stuck holding
  const T = (R.traders || []).filter(t => t && t.address);
  const tTag = t => { const g = [...(t.tags || []), ...(t.maker_token_tags || [])]; return t.twitter_username ? '@' + esc(t.twitter_username) : g.includes('sniper') ? 'sniper' : g.includes('bundler') ? 'bundler' : g.includes('smart_degen') ? 'smart money' : g.includes('kol') || g.includes('renowned') ? 'KOL' : ''; };
  const winners = T.filter(t => +t.realized_profit > 0).sort((a, b) => +b.realized_profit - +a.realized_profit).slice(0, 5);
  const winRows = winners.map(t => `<div class="kolrow"><b>${wLink(R, t.address)}${tTag(t) ? ` <small class="mute">${tTag(t)}</small>` : ''}</b><span class="up">+${usd(+t.realized_profit)}</span><small>in ${usd(+t.buy_volume_cur || +t.history_bought_cost || 0)}, out ${usd(+t.sell_volume_cur || +t.history_sold_income || 0)}${+t.balance > 0 ? ', still holding some' : ', fully out'}</small></div>`).join('');
  const hs = (R.hs || []).filter(h => !h.infra && h.profit != null);
  const red = hs.filter(h => h.profit < 0).sort((a, b) => a.profit - b.profit).slice(0, 4);
  const redRows = red.map(h => `<div class="kolrow"><b>${wLink(R, h.addr)}</b><span class="dn">−${usd(Math.abs(h.profit))}</span><small>holds ${pp(h.pct)}${h.sellN ? `, sold ${pc(h.soldPct)}` : ', hasn’t sold'}</small></div>`).join('');
  const sold = hs.filter(h => h.soldPct > 0.02), sellers = hs.length ? sold.length / hs.length : null;
  const pressure = sellers == null ? '' : `<p class="big"><em>${pc(sellers)}</em> of top holders already took some off the table</p><p class="small">${sold.length} of ${hs.length} wallets sold part of their bag${sold.length ? `, on average ${pc(sold.reduce((t, h) => t + h.soldPct, 0) / sold.length)} of it` : ''}. ${hs.length - sold.length} are diamond-handing so far.</p>`;
  const inner = `<div class="bgrid">
      <div><h4>Who’s stacking, who’s dumping</h4><p class="mute small">Net buys minus sells per wallet type in the top 100.</p><div class="flows">${fl}</div></div>
      <div><h4>Profit takers</h4>${pressure || (noTrades ? `<p class="load small">Loading · ${scanPct(R)}%</p>` : '')}</div>
      <div><h4>Who printed on this</h4>${winRows || (R.traders === undefined || R.traders === null ? `<p class="load small">Loading top traders · ${scanPct(R)}%</p>` : '<p class="mute small">Nobody has locked in real profit yet.</p>')}</div>
      <div><h4>Bagholders in the red</h4>${redRows || (noTrades ? `<p class="load small">Loading · ${scanPct(R)}%</p>` : '<p class="mute small">No big holder is underwater. For now.</p>')}</div>
      <div><h4>Slow ruggers (drip-selling)</h4>${dp || (noTrades ? `<p class="load small">Loading · ${scanPct(R)}%</p>` : '<p class="mute small">No big wallet is drip-selling.</p>')}</div>
      <div><h4>Twin wallets</h4>${tw || '<p class="mute small">No wallet crew funded with the same amount at the same time.</p>'}</div>
      <div><h4>Wash trade</h4>${wsTxt}</div>
      ${ds ? `<div><h4>Wallets splitting tokens to many holders</h4>${ds}</div>` : ''}
    </div>`;
  return `<div class="card full" id="s-bh"><h3><span class="dot" style="background:var(--grn)"></span>Trading behavior</h3>
    ${pro ? inner : `<div class="bgrid"><div><h4>Net flow by wallet type</h4><div class="flows">${fl}</div></div><div><h4>Wash trade</h4>${wsTxt}</div></div>${lockBox(`<div class="bgrid"><div><h4>Slow dumpers</h4>${dp || '<p>–</p>'}</div><div><h4>Twin wallets</h4>${tw || '<p>–</p>'}</div></div>`, `${fx.dumping.length} slow dumpers · ${fx.twins.length} twin wallet groups`, 'Who is drip-selling, which wallets got funded the same amount at the same time')}`}
  </div>`;
}

function cardKol(R, V) {
  const L = (R.kolH || []).slice().sort((a, b) => (+b.usd_value || 0) - (+a.usd_value || 0));
  const mine = (R.hs || []).filter(h => S.kols.some(k => same(k.addr, h.addr)));
  let body;
  if (R.kolH === undefined) body = '<p class="load">Checking which KOLs aped in</p>';
  else if (R.kolH === null) {
    const kh = kolHolders(R);
    body = kh && kh.length ? `<p class="small"><b>${kh.length}</b> known KOL wallets sit in the top holders.</p><div class="kl">` + kh.slice(0, 20).map(x => `<div class="kolrow"><b>${esc(x.n)}</b><span>${pp(x.p)} of supply</span><div class="pnl"><span class="pill">holding</span><a class="pill" href="${expAddr(R.chain, esc(x.a))}" target="_blank" rel="noopener">${esc(short(x.a))}</a></div></div>`).join('') + '</div>'
      : kh ? `<div class="empty">No known KOL wallet in the top 100 holders.</div>${R.gaveUp ? "" : `<p class="load small">Checking KOL trades · ${scanPct(R)}%</p>`}` : gmWait(R, "the KOL list");
  }
  else if (!L.length) body = '<div class="empty">No known KOL wallet has traded this token.</div>';
  else {
    const hold = L.filter(x => +x.balance > 0).length;
    body = `<p class="small"><b>${L.length}</b> KOLs aped in, <b>${hold}</b> still holding.</p><div class="kl">` + L.slice(0, 20).map(x => {
      const n = x.twitter_username ? '@' + x.twitter_username : (x.name || short(x.address)), sold = +x.sell_amount_percentage || 0, pf = +x.profit || 0;
      const stt = +x.balance > 0 ? (sold > 0.05 ? `took ${(sold * 100).toFixed(0)}% profit` : 'holding') : 'exited';
      return `<div class="kolrow"><b>${x.twitter_username ? `<a href="https://x.com/${esc(x.twitter_username)}" target="_blank" rel="noopener">${esc(n)}</a>` : esc(n)}</b><span>${usd(x.usd_value)}</span>
      <div class="pnl"><span class="pill">${esc(stt)}</span><span class="${PLAN.isPro() ? '' : 'blurv'}">Cost ${usd(x.history_bought_cost)}</span><span class="${pf >= 0 ? 'up' : 'dn'} ${PLAN.isPro() ? '' : 'blurv'}">PnL ${pf >= 0 ? '+' : ''}${usd(pf)}</span><span class="mute">in ${x.start_holding_at ? age(x.start_holding_at * 1000) + ' ago' : '?'}</span></div></div>`;
    }).join('') + '</div>' + (PLAN.isPro() ? '' : `<p class="small"><span class="pro">PRO</span> See every KOL’s cost basis and PnL on this token. <a href="#" data-upgrade>Unlock Premium</a></p>`);
  }
  return `<div class="card" id="s-kl"><h3><span class="dot" style="background:var(--pink)"></span>KOLs and smart money</h3>
    ${body}
    ${mine.length ? `<p class="small" style="color:var(--pink)">Wallets from your list holding: ${mine.map(h => esc(S.kols.find(k => same(k.addr, h.addr)).name)).join(', ')}</p>` : ''}
    <ul class="checks">${checksFor(V, 'kol')}</ul></div>`;
}
function xBlock(R) {
  const x = R.xn;
  const head = src => `<h4 class="xh">What CT is saying <span class="pill">${src}</span></h4>`;
  if (x === undefined) return `${head('live')}<p class="load">Reading what CT says about this token</p>`;
  if (!x || !x.ok) {
    if (x?.offline) return '';
    return '';
  }
  const when = `${age(x.at)} ago`;
  if (x.locked) {
    const mo = x.more || {}, st = x.stats || {};
    const bits = [mo.narrative && `${mo.narrative} more narratives`, mo.kols && `${mo.kols} big accounts talking`, mo.posts && `${mo.posts} top posts`, mo.red_flags && `${mo.red_flags} red flags`].filter(Boolean);
    const fake = Array.from({ length: Math.max(3, Math.min(6, mo.posts || 3)) }, (_, i) => `<div class="xp"><b>@${'x'.repeat(6 + i % 4)}</b><span class="ph" style="width:${90 - i * 9}%"></span><span class="ph" style="width:${60 + i * 5}%"></span></div>`).join('');
    return `${head((x.source === 'grok' ? 'Grok' : 'X') + ' · ' + when)}
      ${x.summary ? `<p class="xsum">${esc(x.summary)}</p>` : ''}
      <div class="tags">${(x.narrative || []).map(t => `<span class="tag hot">${esc(t)}</span>`).join('')}${x.buzz ? `<span class="tag">Buzz: ${esc(x.buzz)}</span>` : ''}${st.perH != null ? `<span class="tag">${esc(st.perH)} posts/h</span>` : ''}</div>
      ${lockBox(`<div class="xps">${fake}</div>`, bits.length ? 'Plus ' + bits.join(', ') : 'Read the full X narrative', 'Full TL;DR, which KOLs are shilling, top posts and red flags, refreshed every 10 min')}`;
  }
  const kols = (x.kols || []).slice(0, 5).map(k => `<div class="kolrow"><b><a href="https://x.com/${esc(String(k.handle).replace(/^@/, ''))}" target="_blank" rel="noopener">@${esc(String(k.handle).replace(/^@/, ''))}</a></b><span class="mute small">${k.followers ? esc(isFinite(+k.followers) ? num(+k.followers, 1) : k.followers) + ' follow' : ''}</span><small>${esc(k.gist || '')}</small></div>`).join('');
  const posts = (x.posts || []).slice(0, 6).map(p => `<a class="xp" href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener"><b>@${esc(String(p.handle || '').replace(/^@/, ''))}</b>${p.t ? ` <small class="mute">${age(p.t)} ago</small>` : ''}<span>${esc(p.text || '')}</span>${p.likes != null ? `<small class="mute">♥ ${num(p.likes || 0, 0)} · ↻ ${num(p.rts || 0, 0)} · 👁 ${num(p.views || 0, 0)}</small>` : ''}</a>`).join('');
  if (x.source === 'grok') {
    return `${head('Grok · ' + when)}
      <p class="xsum">${esc(x.summary || '')}</p>
      <div class="tags">${(x.narrative || []).map(t => `<span class="tag hot">${esc(t)}</span>`).join('')}${x.sentiment ? `<span class="tag">Sentiment: ${esc(x.sentiment)}</span>` : ''}${x.buzz ? `<span class="tag">Buzz: ${esc(x.buzz)}</span>` : ''}</div>
      ${(x.red_flags || []).length > 1 ? `<ul class="checks">${x.red_flags.slice(1).map(f => `<li class="b">${esc(f)}</li>`).join('')}</ul>` : ''}
      ${kols ? `<div class="kl">${kols}</div>` : ''}
      ${posts ? `<div class="xps">${posts}</div>` : ''}
      ${(x.sources || []).length ? `<p class="note">Sources: ${x.sources.slice(0, 6).map((u, i) => `<a href="${esc(safeUrl(u))}" target="_blank" rel="noopener">[${i + 1}]</a>`).join(' ')}</p>` : ''}`;
  }
  const st = x.stats || {};
  return `${head('twitterapi.io · ' + when)}
    ${x.summary ? `<p class="xsum">${esc(x.summary)}</p>` : ''}
    <div class="tags">${(x.narrative || []).map(t => `<span class="tag hot">${esc(t)}</span>`).join('')}${x.buzz ? `<span class="tag">Buzz: ${esc(x.buzz)}</span>` : ''}</div>
    ${(x.red_flags || []).length > 1 ? `<ul class="checks">${x.red_flags.slice(1).map(f => `<li class="b">${esc(f)}</li>`).join('')}</ul>` : ''}
    <div class="facts"><div><small>Posts per hour</small><b>${st.perH != null ? st.perH : '–'}</b></div><div><small>Unique posters</small><b>${num(st.authors || 0, 0)}</b></div><div><small>Posts with the CA</small><b>${num(st.withCa || 0, 0)}/${num(st.posts || 0, 0)}</b></div><div><small>Latest post</small><b>${st.newest ? age(st.newest) + ' ago' : 'None'}</b></div></div>
    ${kols ? `<p class="small"><b>Big accounts talking about it</b></p><div class="kl">${kols}</div>` : ''}
    ${posts ? `<div class="xps">${posts}</div>` : ''}`;
}
function cardSocial(R, V, m) {
  const gi = R.gi || {}, lk = gi.link || {}, P = R.P || {}, info = P.info || {}, dv = gi.dev || {};
  const desc = R.gt?.description || lk.description || '';
  const links = [];
  (info.websites || []).forEach(w => links.push(['Website', w.url]));
  (info.socials || []).forEach(s => links.push([s.type === 'twitter' ? 'X' : s.type === 'telegram' ? 'Telegram' : s.type, s.url]));
  if (!links.some(l => l[0] === 'X') && lk.twitter_username) links.push(['X', 'https://x.com/' + lk.twitter_username]);
  if (!links.some(l => l[0] === 'Website') && lk.website) links.push(['Website', lk.website]);
  if (!links.some(l => l[0] === 'Telegram') && lk.telegram) links.push(['Telegram', lk.telegram]);
  const paid = (R.orders || []).filter(o => o.status === 'approved');
  const tags = [];
  (R.metaHits || []).forEach(x => tags.push(['hot', 'Narrative: ' + x]));
  if (paid.length) tags.push(['warn', 'Dex paid']);
  if (+dv.dexscr_boost_fee > 0) tags.push(['warn', 'Paid for a $' + dv.dexscr_boost_fee + ' boost']);
  if (+dv.cto_flag) tags.push(['hot', 'CTO']);
  if (gi.og) tags.push(['', 'OG']);
  if (+gi.visiting_count) tags.push(['', `${num(gi.visiting_count, 0)} lookups`]);
  const xq = `https://x.com/search?q=${encodeURIComponent('$' + m.sym)}&f=live`, xca = `https://x.com/search?q=${encodeURIComponent(R.ca)}&f=live`;
  return `<div class="card full" id="s-sc"><h3><span class="dot" style="background:var(--yel)"></span>Social</h3>
    ${desc ? `<p>${esc(desc.length > 380 ? desc.slice(0, 380) + '…' : desc)}</p>` : R.gt === undefined && !R.gi ? '<p class="load">Reading the description</p>' : '<p class="mute">No project description. Classic.</p>'}
    ${tags.length ? `<div class="tags">${tags.map(t => `<span class="tag ${t[0]}">${esc(t[1])}</span>`).join('')}</div>` : ''}
    ${R.gi ? `<div class="facts"><div><small>X renames</small><b>${(dv.twitter_name_change_history || []).length}x</b></div><div><small>Dev deleted promo posts</small><b>${val(dv.twitter_del_post_token_count, ' tokens')}</b></div><div><small>Logo reused on</small><b>${val(gi.image_dup_count, ' other tokens')}</b></div><div><small>This X account is tied to</small><b>${val(dv.twitter_create_token_count, " tokens")}</b></div></div>` : gmWait(R, 'community stats')}
    ${xBlock(R)}
    ${typeof xCoinBlock === 'function' ? xCoinBlock(R) : ''}${typeof pfCoinBlock === 'function' ? pfCoinBlock(R) : ''}
    <ul class="checks">${checksFor(V, 'social')}</ul>
    <div class="links2">${links.map(l => `<a href="${esc(safeUrl(l[1]))}" target="_blank" rel="noopener">${esc(l[0])}</a>`).join('')}<a href="${esc(xq)}" target="_blank" rel="noopener">${esc('$' + m.sym)} chatter on X</a><a href="${esc(xca)}" target="_blank" rel="noopener">Who posted the CA</a></div></div>`;
}

/* ---------- launch stage ---------- */
function cardLaunch(R) {
  const gi = R.gi || {}, P = R.P || {};
  const plat = gi.launchpad_platform || (/pump$/i.test(R.ca) ? 'Pump.fun' : '');
  const created = +gi.creation_timestamp || (P.pairCreatedAt ? P.pairCreatedAt / 1000 : 0);
  const mig = +gi.migrated_timestamp || 0;
  const prog = gi.launchpad_progress != null ? +gi.launchpad_progress : null;
  const onCurve = plat && (+gi.launchpad_status === 0 || (prog != null && prog < 1 && !mig));
  let stage, cls;
  if (!R.gi && !R.P) return '';
  if (onCurve) { stage = `Still on the ${plat} bonding curve`; cls = 'w'; }
  else if (plat && mig) { stage = `Migrated to DEX from ${plat}`; cls = 'g'; }
  else if (plat) { stage = `Launched on ${plat}`; cls = 'g'; }
  else { stage = 'No launchpad, pool created straight on a DEX'; cls = 'g'; }
  const pools = (R.pairs || []).filter(p => (p.liquidity?.usd || 0) > 0).slice(0, 5);
  const pct = prog != null ? Math.max(0, Math.min(1, prog)) : null;
  return `<div class="card" id="s-ln"><h3><span class="dot" style="background:var(--blue)"></span>Launch stage</h3>
    <p class="big">${esc(stage)}</p>
    ${pct != null && plat ? `<div class="curve"><i style="width:${(pct * 100).toFixed(1)}%"></i><span>${(pct * 100).toFixed(pct < 1 ? 1 : 0)}% bonding curve</span></div>` : ''}
    <div class="facts">
      <div><small>Created</small><b>${created ? age(created * 1000) + ' ago' : '–'}</b></div>
      <div><small>${onCurve ? 'Status' : 'Migrated after'}</small><b>${onCurve ? 'Not on DEX yet' : mig && created ? dur(mig - created) : '–'}</b></div>
      <div><small>ATH mcap</small><b>${gi.ath_price && gi.total_supply ? usd(+gi.ath_price * +gi.total_supply) : '–'}</b></div>
      <div><small>Pools</small><b>${(R.pairs || []).length || '–'}</b></div>
    </div>
    ${onCurve ? `<p class="small">On the bonding curve you can only sell back into the curve. ${pct != null && pct < 0.3 ? 'Super early on the curve, most tokens die right here.' : pct != null && pct >= 0.8 ? 'Curve almost full, migration usually gets wild.' : ''}</p>` : ''}
    ${pools.length ? `<div class="kl">${pools.map(p => `<div class="kolrow"><b>${esc(p.dexId)}${p.labels?.length ? ` <small class="mute">${esc(p.labels.join(', '))}</small>` : ''}</b><span>${usd(p.liquidity.usd)}</span><small>Vol 24h ${usd(p.volume?.h24)}${p.pairCreatedAt ? ` · pool created ${age(p.pairCreatedAt)} ago` : ''}</small></div>`).join('')}</div>` : ''}
  </div>`;
}

/* ---------- bubble map ---------- */
function classify(h) {
  if (S.kols.some(k => same(k.addr, h.addr)) || h.kol) return 'kol';
  if (h.devSide) return 'dev';
  if (h.infra) return /burn|dead|lock/i.test(h.exchange) ? 'lock' : 'lp';
  if (h.sniper || h.bundler || h.rat) return 'rat';
  if (h.smart) return 'sm';
  return 'h';
}
function drawBub(R) {
  const svg = $('#bub'), hl = $('#hl'); if (!svg || !R.hs) return;
  const W = svg.clientWidth || 500, H = Math.max(340, Math.min(460, W * .8));
  svg.style.height = H + 'px';
  const an = R.an, pct = h => +h.pct || 0;
  const ops = an ? an.ops : R.hs.filter(h => !h.infra).slice(0, 40).map(h => ({ wallets: [h], share: 0 }));
  const infraAll = R.hs.filter(h => h.infra);
  const infra = R.bubInfra ? infraAll.slice(0, 3).map(h => ({ wallets: [{ ...h, label: h.exchange || 'pool' }], single: true, infra: true })) : [];
  let gi = 0;
  const groups = [...ops.map(o => ({ o, wallets: o.wallets.map(w => ({ ...w })), single: o.wallets.length === 1, col: o.wallets.length > 1 ? OPC[(gi++) % OPC.length] : null })), ...infra];
  const real = groups.filter(g => !g.infra).flatMap(g => g.wallets), max = Math.max(...real.map(pct), .01), sc = Math.min(W, H) * .13;
  // infra bubbles are capped so one 90% pool can't swallow the map
  const rad = h => h.infra ? Math.min(sc * 1.15, Math.max(14, Math.sqrt(pct(h) / max) * sc)) : Math.max(7, Math.sqrt(pct(h) / max) * sc);
  groups.forEach(g => {
    const B = [];
    g.wallets.sort((a, b) => pct(b) - pct(a)).forEach(h => { const r = rad(h); let x = 0, y = 0; if (B.length) { for (let t = 1; t < 3000; t++) { const a = t * .5, d = t * .35; x = Math.cos(a) * d; y = Math.sin(a) * d; if (B.every(b => Math.hypot(b.x - x, b.y - y) >= b.r + r + 1.5)) break; } } B.push({ h, x, y, r }); });
    g.B = B; g.R = Math.max(...B.map(b => Math.hypot(b.x, b.y) + b.r)) + (g.single ? 0 : 6);
  });
  const cx = W / 2, cy = H / 2, Pl = [];
  groups.sort((a, b) => b.R - a.R).forEach(g => { let x = cx, y = cy; if (Pl.length) { for (let t = 1; t < 9000; t++) { const a = t * .37, d = t * .45; x = cx + Math.cos(a) * d; y = cy + Math.sin(a) * d * .85; if (x - g.R < 2 || x + g.R > W - 2 || y - g.R < 16 || y + g.R > H - 2) continue; if (Pl.every(p => Math.hypot(p.x - x, p.y - y) >= p.R + g.R + 4)) break; } } g.x = x; g.y = y; Pl.push(g); });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  let idx = 0; const rows = [];
  svg.innerHTML = groups.map(g => {
    const n = g.col ? OPC.indexOf(g.col) + 1 : 0;
    const ring = g.single ? '' : `<circle cx="${g.x}" cy="${g.y}" r="${g.R}" fill="${g.col}" fill-opacity=".14" stroke="${g.col}" stroke-width="2.5" stroke-dasharray="5 4"/>`;
    const lab = !g.single && g.R > 30 ? `<text x="${g.x}" y="${g.y - g.R - 5}" text-anchor="middle" font-family="Unbounded,sans-serif" font-weight="800" font-size="11" fill="#f1f0ff" stroke="#0a0c1b" stroke-width="4" paint-order="stroke">Cluster ${n} · ${(g.o.share * 100).toFixed(1)}%</text>` : '';
    return `<g class="grp" data-op="${g.o ? g.o.rank : ''}">${ring}${lab}` + g.B.map(b => {
      const i = idx++, k = classify(b.h), c = g.single ? KIND[k][0] : g.col; rows.push({ i, h: b.h, c, grp: n ? 'N' + n : '' });
      const x = g.x + b.x, y = g.y + b.y, t = b.r > 18 ? `<text x="${x}" y="${y + 4}" text-anchor="middle" font-family="Unbounded,sans-serif" font-weight="700" font-size="${Math.min(13, b.r * .4)}" fill="${['#5d6396', '#3b4dff', '#7d8bff', '#e8452c', '#c46bff'].includes(c) ? '#fff' : '#0f1130'}" pointer-events="none">${pct(b.h).toFixed(1)}%</text>` : '';
      return `<g data-i="${i}" class="b" style="${R._bub ? 'animation:none' : `animation-delay:${Math.min(i * .025, 1).toFixed(2)}s`}"><circle cx="${x}" cy="${y}" r="${b.r}" fill="${c}" stroke="#0a0c1b" stroke-width="1.5"><title>${esc(b.h.addr)} · ${pct(b.h).toFixed(2)}%${b.h.label ? ' · ' + esc(b.h.label) : ''}</title></circle>${t}</g>`;
    }).join('') + '</g>';
  }).join('');
  if (!R.bubInfra) infraAll.slice(0, 3).forEach(h => rows.push({ i: -1, h: { ...h, label: h.exchange || 'Pool / LP' }, c: KIND[classify(h)][0], grp: '', off: true }));
  rows.sort((a, b) => pct(b.h) - pct(a.h));
  const ib = $('#bubInfra'); if (ib) { const s = infraAll.reduce((t, h) => t + pct(h), 0); ib.hidden = !infraAll.length; ib.setAttribute('aria-pressed', !!R.bubInfra); ib.textContent = `${R.bubInfra ? 'Hide' : 'Show'} pools / LP / CEX (${s.toFixed(1)}%)`; ib.onclick = () => { R.bubInfra = !R.bubInfra; R._bub = true; drawBub(R); }; }
  const mx = Math.max(...rows.filter(r => !r.off).map(r => pct(r.h)), .01);
  hl.innerHTML = rows.map((r, n) => `<div data-i="${r.i}"${r.off ? ' class="off" title="Pool / LP / CEX, hidden from the map"' : ''}><span class="mute">${n + 1}</span><span title="${esc(r.h.addr)}">${esc(r.h.label || short(r.h.addr))}${r.grp ? ` <b style="color:${r.c}">${r.grp}</b>` : ''}<em style="width:${Math.min(100, Math.max(2, pct(r.h) / mx * 100))}%;background:${r.c}"></em></span><b style="text-align:right">${pct(r.h).toFixed(2)}%</b></div>`).join('');
  const on = i => { hl.querySelectorAll('div').forEach(d => d.classList.toggle('on', d.dataset.i == i)); svg.querySelectorAll('g.b').forEach(g => g.style.opacity = i == null || g.dataset.i == i ? 1 : .3); };
  const onOp = r => { svg.querySelectorAll('g.grp').forEach(g => g.style.opacity = r == null || g.dataset.op == r ? 1 : .15); $$('.op').forEach(b => b.classList.toggle('on', b.dataset.op == r)); };
  svg.onmouseover = e => { const g = e.target.closest('g.b'); on(g ? g.dataset.i : null); }; svg.onmouseleave = () => on(null);
  svg.onclick = e => { const g = e.target.closest('g.b'); if (g) copy(rows.find(r => r.i == g.dataset.i).h.addr); };
  hl.onmouseover = e => { const d = e.target.closest('div[data-i]'); on(d ? d.dataset.i : null); }; hl.onmouseleave = () => on(null);
  hl.onclick = e => { const d = e.target.closest('div[data-i]'); if (d) copy(rows.find(r => r.i == d.dataset.i).h.addr); };
  $$('.op').forEach(b => { b.onclick = () => { const was = b.classList.contains('on'); onOp(was ? null : b.dataset.op); if (!was) svg.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }); }; });
  R._bub = true;
}
