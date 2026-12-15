/* soi. forensics — đọc onchain từng ví: ví dev, ví nghi của dev, phân loại holder, ví giống nhau,
 * ví đang xả dần, wash trade và tổng % cung nằm trong tay phe dev.
 * Chỉ dùng số liệu thật từ GMGN (holder, hoạt động ví, top trader, wallet_stats) và chuỗi nguồn tiền đã truy.
 * Module thuần: không đụng DOM, chạy được cả trong Node để test. */
(function (root) {
  const CLS = {
    dev: ['Ví dev', '#ffd60a'],
    devside: ['Nghi phe dev', '#ff4d3d'],
    bundle: ['Bundle', '#ff7a3d'],
    sniper: ['Sniper', '#ff3d8b'],
    fresh: ['Ví mới', '#b18cff'],
    bot: ['Bot', '#7b8099'],
    kol: ['KOL', '#ff3d8b'],
    smart: ['Smart money', '#12b76a'],
    cex: ['Ví sàn', '#3b4dff'],
    pool: ['Pool / khoá', '#4a4f7a'],
    real: ['Cá nhân', '#9fd3ff'],
  };
  const DAY = 86400;
  const rel = (a, b) => Math.abs(a - b) / Math.max(a, b, 1e-9);
  const SUS = 3, WATCH = 2;   // ngưỡng điểm: ≥3 nghi phe dev, 2 đáng ngờ

  /* ---------- lịch sử dev qua các token trước ---------- */
  function devHistory(ctx) {
    const now = ctx.now / 1000;
    const toks = (ctx.devToks || []).filter(t => t.token_address !== ctx.ca);
    const old = toks.filter(t => now - (+t.create_timestamp || now) > DAY);
    const drained = toks.filter(t => t.liquidity_less_4k === true || (t.pool_liquidity != null && +t.pool_liquidity < 4000 && t.is_open));
    const dead = old.filter(t => +t.market_cap < 5000);
    const opened = toks.filter(t => t.is_open);
    const best = toks.slice().sort((a, b) => (+b.token_ath_mc || 0) - (+a.token_ath_mc || 0))[0] || null;
    const br = toks.map(t => +t.bundler_rate).filter(v => isFinite(v));
    // dev bán token của chính mình sau bao lâu
    const firstSell = {};
    for (const a of ctx.devSells || []) {
      if (a.event_type !== 'sell') continue;
      const ta = a.token?.address; if (!ta) continue;
      if (!firstSell[ta] || a.timestamp < firstSell[ta]) firstSell[ta] = a.timestamp;
    }
    const delays = toks.filter(t => firstSell[t.token_address]).map(t => ({ sym: t.symbol, ca: t.token_address, s: firstSell[t.token_address] - (+t.create_timestamp || firstSell[t.token_address]) }));
    const quick = delays.filter(d => d.s <= 3600);
    const rows = toks.slice().sort((a, b) => b.create_timestamp - a.create_timestamp).slice(0, 12).map(t => ({
      ca: t.token_address, sym: t.symbol, ts: +t.create_timestamp, mc: +t.market_cap || 0, ath: +t.token_ath_mc || 0, holders: +t.holders || 0,
      open: !!t.is_open, drained: drained.includes(t), dead: dead.includes(t), bundler: isFinite(+t.bundler_rate) ? +t.bundler_rate : null,
      sellAfter: firstSell[t.token_address] ? firstSell[t.token_address] - (+t.create_timestamp || 0) : null,
    }));
    return {
      n: toks.length, old: old.length, opened: opened.length, drained: drained.length, dead: dead.length,
      rugRate: old.length ? (new Set([...dead, ...drained.filter(t => old.includes(t))]).size) / old.length : null,
      best: best && +best.token_ath_mc ? { sym: best.symbol, ca: best.token_address, ath: +best.token_ath_mc, mc: +best.market_cap || 0 } : null,
      bundlerAvg: br.length ? br.reduce((s, v) => s + v, 0) / br.length : null,
      sellsKnown: delays.length, quickDumps: quick.length,
      fastest: delays.length ? Math.min(...delays.map(d => d.s)) : null,
      rows, sellsLoaded: Array.isArray(ctx.devSells),
    };
  }

  /* ---------- dev với token này ---------- */
  function devHere(ctx, byAddr) {
    const acts = ctx.devAct || [];
    const bought = acts.filter(a => a.event_type === 'buy').reduce((s, a) => s + (+a.token_amount || 0), 0);
    const sold = acts.filter(a => a.event_type === 'sell').reduce((s, a) => s + (+a.token_amount || 0), 0);
    const outs = acts.filter(a => /transfer/.test(a.event_type) && a.to_address && a.to_address !== ctx.creator);
    const sentTo = [...new Set(outs.map(a => a.to_address))];
    const firstSell = acts.filter(a => a.event_type === 'sell').map(a => a.timestamp).sort((a, b) => a - b)[0];
    const h = byAddr.get(ctx.creator);
    const w = ctx.ws[ctx.creator];
    return {
      addr: ctx.creator, loaded: Array.isArray(ctx.devAct),
      bought, sold, sentTo, sentAmt: outs.reduce((s, a) => s + (+a.token_amount || 0), 0),
      firstSellAfter: firstSell && ctx.launchTs ? firstSell - ctx.launchTs : null,
      holdPct: h ? h.pct : (ctx.devHoldRate != null ? ctx.devHoldRate * 100 : null),
      sol: w ? +w.native_balance : null, created: w?.common?.created_token_count ?? null,
      fundFrom: w?.common?.fund_from || '', fundAddr: w?.common?.fund_from_address || (ctx.chains[ctx.creator] || [])[0] || '',
      fundAmt: w?.common?.fund_amount ? +w.common.fund_amount : null, fundTs: w?.common?.fund_from_ts || null,
      chain: ctx.chains[ctx.creator] || [],
    };
  }

  /* ---------- ví giống nhau: nạp cùng số tiền, gần cùng lúc ---------- */
  function twins(H, hub) {
    const c = H.filter(h => h.fundAmt > 0.05 && h.fundTs && !h.infra).sort((a, b) => a.fundTs - b.fundTs);
    const groups = [], used = new Set();
    for (let i = 0; i < c.length; i++) {
      if (used.has(c[i].addr)) continue;
      const g = [c[i]];
      for (let j = i + 1; j < c.length && c[j].fundTs - c[i].fundTs <= 1800; j++) if (!used.has(c[j].addr) && rel(c[j].fundAmt, c[i].fundAmt) <= 0.03) g.push(c[j]);
      // bỏ trường hợp cùng được một ví sàn nạp (rút từ sàn trùng số là chuyện thường)
      if (g.length >= 3 && !g.every(h => hub.has(h.funder))) { g.forEach(h => used.add(h.addr)); groups.push({ ws: g.map(h => h.addr), amt: g[0].fundAmt, ts: g[0].fundTs, pct: g.reduce((s, h) => s + h.pct, 0) }); }
    }
    return groups;
  }

  /* ---------- wash trade từ top trader ---------- */
  function wash(traders, ctx) {
    if (!traders) return null;
    let all = 0, w = 0; const ws = [], funders = {};
    for (const t of traders) {
      const b = +t.buy_volume_cur || 0, s = +t.sell_volume_cur || 0, n = (+t.buy_tx_count_cur || 0) + (+t.sell_tx_count_cur || 0);
      if (+t.addr_type === 1 || +t.addr_type === 2) continue;
      all += b + s;
      const hold = (+t.amount_percentage || 0) * 100;
      if (Math.min(b, s) >= 300 && Math.min(b, s) / Math.max(b, s) >= 0.85 && n >= 10 && hold < 0.1) {
        w += b + s; ws.push({ addr: t.address, vol: b + s, n, funder: t.native_transfer?.from_address || '' });
        const f = t.native_transfer?.from_address; if (f) funders[f] = (funders[f] || 0) + 1;
      }
    }
    const shared = Object.values(funders).filter(n => n >= 2).reduce((s, n) => s + n, 0);
    return { n: ws.length, share: all ? w / all : 0, vol: w, ws: ws.sort((a, b) => b.vol - a.vol).slice(0, 8), sharedFunder: shared, vol24: ctx.vol24 || null };
  }

  /* ---------- chạy ---------- */
  function analyze(R0) {
    const ctx = Object.assign({ now: Date.now(), ws: {}, chains: {}, kols: {} }, R0);
    const all = ctx.hs || [];
    const byAddr = new Map(all.map(h => [h.addr, h]));
    const ex = root.SOI_EXCHANGES || {};
    const cexF = ctx.cexFunded || {};
    const an = ctx.an;
    // ví sàn / ví trả tiền cho quá nhiều ví: không dùng làm bằng chứng liên kết
    const kids = {};
    all.forEach(h => { if (h.funder) kids[h.funder] = (kids[h.funder] || 0) + 1; });
    const hub = new Set([...Object.keys(ex), ...Object.keys(cexF), ...Object.keys(kids).filter(k => kids[k] >= 25)]);
    const isHub = a => !a || hub.has(a) || ex[a];

    const dev = ctx.creator ? devHere(ctx, byAddr) : null;
    const devRoots = new Set();
    if (ctx.creator) {
      (ctx.chains[ctx.creator] || []).forEach(a => { if (!isHub(a)) devRoots.add(a); });
      if (dev?.fundAddr && !isHub(dev.fundAddr) && !dev.fundFrom) devRoots.add(dev.fundAddr);
    }
    const sentSet = new Set(dev?.sentTo || []);
    // ví phân phối: chuyển token cho từ 3 holder top trở lên
    const tinC = {};
    all.forEach(h => { if (h.tIn && !h.infra) tinC[h.tIn] = (tinC[h.tIn] || 0) + 1; });
    const dist = Object.entries(tinC).filter(([a, n]) => n >= 3).map(([a, n]) => {
      const info = (ctx.acct || {})[a] || {}, rc = all.filter(h => h.tIn === a);
      const big = info.sol != null && info.sol >= 300, cex = ex[a] || big;
      return { addr: a, n, pct: rc.reduce((s, h) => s + h.pct, 0), sol: info.sol ?? null, prog: !!info.prog, cex: !!cex, name: ex[a] || '', dev: a === ctx.creator || sentSet.has(a) || devRoots.has(a) };
    }).sort((a, b) => b.pct - a.pct);
    const distOf = new Map(dist.map(d => [d.addr, d]));
    const devFirst = byAddr.get(ctx.creator)?.ts || ctx.launchTs || 0;
    const opOf = new Map();
    (an?.ops || []).forEach(o => o.wallets.forEach(w => opOf.set(w.addr, o)));

    // ---- chấm điểm từng ví ----
    const W = all.filter(h => h.bal > 0).map(h => {
      const ws = ctx.ws[h.addr];
      const age = h.created ? (h.ts || ctx.now / 1000) - h.created : null;
      const o = {
        addr: h.addr, pct: h.pct, bal: h.bal, avgCost: h.avgCost || 0, label: h.label, infra: h.infra, exchange: h.exchange,
        sol: h.sol, age, created: h.created, fund: h.funder ? { from: h.funder, name: h.fundName, amt: h.fundAmt, ts: h.fundTs } : null,
        tIn: h.tIn, buyN: h.buyN, sellN: h.sellN, soldPct: h.soldPct, profit: h.profit, netUsd: h.netUsd, buyUsd: h.buyUsd,
        ts: h.ts, lastTs: h.lastTs, tags: h.rawTags || [], susp: h.susp,
        hist: ws ? { tokens: +ws.pnl_stat?.token_num || 0, win: ws.pnl_stat?.winrate != null ? +ws.pnl_stat.winrate : null, buys: +ws.buy || 0, sells: +ws.sell || 0, pnl: +ws.realized_profit || 0, made: +ws.common?.created_token_count || 0, cex: ws.common?.fund_from || '' } : null,
        score: 0, why: [], cls: 'real',
      };
      const ac = (ctx.acct || {})[h.addr];
      if (h.infra || (ac && ac.prog)) { o.cls = 'pool'; if (!h.infra) o.why.push('Tài khoản do chương trình nắm (pool, vault hoặc khoá), không phải ví người'); return o; }
      if (h.exchange && !h.infra) { o.cls = 'cex'; return o; }
      if (h.addr === ctx.creator) { o.cls = 'dev'; o.score = 9; o.why.push('Ví tạo token'); return o; }
      const add = (n, t) => { o.score += n; o.why.push(t); };
      const ch = (ctx.chains[h.addr] || [h.funder]).filter(Boolean).slice(0, 3);
      if (sentSet.has(h.addr)) add(4, 'Dev chuyển token trực tiếp cho ví này');
      if (h.tIn && h.tIn === ctx.creator) add(4, 'Nhận token từ ví dev');
      else if (distOf.has(h.tIn)) { const d = distOf.get(h.tIn); if (d.dev) add(3, `Nhận token từ ví phân phối phía dev ${h.tIn.slice(0, 4)}…`); else if (!d.cex && !d.prog) add(2, `Nhận token từ ví ${h.tIn.slice(0, 4)}… (ví này chia token cho ${d.n} holder top)`); }
      const fi = ch.indexOf(ctx.creator);
      if (fi >= 0) add(fi === 0 ? 4 : 3, fi === 0 ? 'Được ví dev nạp tiền' : `Được ví dev nạp tiền qua ${fi} ví trung gian`);
      else { const k = ch.findIndex(a => devRoots.has(a)); if (k >= 0) add(3, 'Chung ví mẹ với dev' + (k ? ` (cách ${k + 1} bước)` : '')); }
      if (h.bundler) add(2, 'Mua bundle lúc mở bán');
      if (devFirst && h.ts && Math.abs(h.ts - devFirst) <= 2 && !h.transferIn) add(1, 'Mua cùng giây với dev');
      else if (h.sniper) add(1, 'Mua trong vài giây đầu');
      const fresh = h.freshTag || (age != null && age >= 0 && age < 3 * DAY);
      const thin = o.hist ? o.hist.tokens <= 3 && o.hist.buys <= 6 : h.buyN <= 2;
      if (fresh && thin) add(1, 'Ví mới tạo, gần như chỉ mua token này');
      if (h.fundTs && h.ts && h.ts - h.fundTs >= 0 && h.ts - h.fundTs < 6 * 3600 && !isHub(h.funder)) add(1, 'Được nạp tiền ngay trước khi mua');
      if (o.hist?.made > 0) add(1, `Ví này từng tạo ${o.hist.made} token`);
      if (h.susp) add(1, 'GMGN gắn cờ đáng ngờ');
      if (!h.buyN && (h.transferIn || h.tIn) && h.pct >= 0.3) add(1, 'Không mua lần nào, chỉ nhận token chuyển vào');
      o._fresh = fresh;
      return o;
    });
    const byW = new Map(W.map(o => [o.addr, o]));

    // ---- lan truyền: nhận token từ / chung nhóm với ví đã nghi ----
    for (let pass = 0; pass < 2; pass++) {
      const hot = new Set(W.filter(o => o.cls === 'dev' || o.score >= SUS).map(o => o.addr));
      for (const o of W) {
        if (o.cls !== 'real' || o.score >= SUS) continue;
        if (o.tIn && hot.has(o.tIn) && !o.why.some(t => t.startsWith('Nhận token từ ví nghi'))) { o.score += 3; o.why.push('Nhận token từ ví nghi phe dev ' + o.tIn.slice(0, 4) + '…'); }
        const op = opOf.get(o.addr);
        if (op && op.wallets.length > 1 && op.level === 'proven' && op.wallets.some(w => w.addr !== o.addr && hot.has(w.addr)) && !o.why.some(t => t.startsWith('Cùng nhóm ví'))) { o.score += 2; o.why.push('Cùng nhóm ví (chung nguồn tiền) với ví nghi phe dev'); }
      }
    }
    const tw = twins(all.filter(h => !h.infra), hub);
    const hot2 = new Set(W.filter(o => o.cls === 'dev' || o.score >= SUS).map(o => o.addr));
    tw.forEach(g => { if (g.ws.some(a => hot2.has(a))) g.ws.forEach(a => { const o = byW.get(a); if (o && o.cls === 'real' && o.score < SUS) { o.score += 1; o.why.push('Nạp cùng số tiền, cùng lúc với ví nghi phe dev'); } }); g.dev = g.ws.some(a => hot2.has(a)); });

    // ---- phân loại ----
    for (const o of W) {
      if (o.cls !== 'real') continue;
      const h = byAddr.get(o.addr);
      if (o.score >= SUS) o.cls = 'devside';
      else if (h.bundler) o.cls = 'bundle';
      else if (h.sniper) o.cls = 'sniper';
      else if (h.kol || ctx.kols[o.addr]) o.cls = 'kol';
      else if (h.smart) o.cls = 'smart';
      else if ((o.buyN + o.sellN) >= 150 || (o.hist && o.hist.buys + o.hist.sells > 20000)) o.cls = 'bot';
      else if (o._fresh) o.cls = 'fresh';
      o.watch = o.score >= WATCH && o.score < SUS;
      delete o._fresh;
    }

    // ---- ví đang xả dần ----
    const nowS = ctx.now / 1000;
    const dumping = W.filter(o => !o.infra && o.cls !== 'cex' && o.sellN >= 4 && o.soldPct >= 0.15 && o.soldPct <= 0.92 && o.pct >= 0.15 && (!o.lastTs || nowS - o.lastTs < 2 * DAY))
      .sort((a, b) => b.pct - a.pct).slice(0, 8);

    // ---- tổng hợp theo nhóm ----
    const sum = {}, flow = {}, cnt = {};
    for (const o of W) { sum[o.cls] = (sum[o.cls] || 0) + o.pct; cnt[o.cls] = (cnt[o.cls] || 0) + 1; flow[o.cls] = (flow[o.cls] || 0) + (o.netUsd || 0); }
    const g = k => sum[k] || 0;
    const camp = g('dev') + g('devside') + g('bundle');
    const covered = W.reduce((s, o) => s + o.pct, 0);
    const sn = W.filter(o => byAddr.get(o.addr)?.sniper);
    const snAll = (ctx.hs || []).filter(h => h.sniper);
    return {
      CLS, W: W.sort((a, b) => b.pct - a.pct), dev, dist, devHist: devHistory(ctx), twins: tw, dumping, wash: wash(ctx.traders, ctx),
      sum, cnt, flow, covered, camp,
      campParts: { dev: g('dev'), devside: g('devside'), bundle: g('bundle') },
      risky: camp + g('sniper') + g('fresh'),
      real: g('real') + g('kol') + g('smart'),
      pool: g('pool'), cex: g('cex'),
      sniper: { n: snAll.length, hold: sn.reduce((s, o) => s + o.pct, 0), sold: snAll.filter(h => h.soldPct >= 0.9).length },
      suspects: W.filter(o => o.cls === 'devside').sort((a, b) => b.score - a.score || b.pct - a.pct),
      watch: W.filter(o => o.watch),
    };
  }

  root.SoiFx = { analyze, CLS, SUS, WATCH };
  if (typeof module !== 'undefined') module.exports = root.SoiFx;
})(typeof window !== 'undefined' ? window : globalThis);
