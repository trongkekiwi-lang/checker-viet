/* Degen Eye engine — pure holder analysis (no network), shared by every feature.
 *
 * Ported from crawlscan detect.py (MIT): cluster wallets into "operators" with union-find, "packs",
 * dump impact 1-(R/(R+q))^2, weighted 0–100 score with hard gates, rug projection.
 * From aiagentzoo (MIT): 3-hop funding trace, KOL side wallets, skip CEX wallets when linking.
 *
 * Normalized input (see normalize in index.html):
 *   holders: [{addr, bal, infra, kind, fresh, transferIn, sniper, bundler, sold, devSide,
 *              funder, fundTs, out, buyUsd, ts, label}]
 *   ctx: {supply, reserve, liqUsd, launchTs, creator, chains: {addr:[f1,f2,f3]},
 *         cexLabel: {addr:true}, kols: {addr:name}}
 */
(function (root) {
  'use strict';
  const C = {
    TOP: 40, DUST: 0.001,
    SNIPER_S: 30,
    HUB_KIDS: 50,            // a wallet funding ≥ 50 wallets in the set is a hub, never link through it
    PACK_MIN: 3, PACK_WINDOW_S: 1, PACK_SPREAD: 0.30, PACK_WEIGHT: 0.6,
    MIN_HOLDERS: 10,
    WEIGHTS: { operator: 35, virgin: 25, transfer: 20, sniper: 10, concentration: 10 },
    SCALE: {
      operator: [0.10, 0.60], operator_share: [0.05, 0.25], virgin: [0.10, 0.80],
      transfer: [0.01, 0.10], sniper: [0.01, 0.15], concentration: [0.25, 0.70],
    },
    GATE_IMPACT: 0.50, GATE_VIRGIN: 0.80, GATE_VIRGIN_MIN: 5, GATE_TRANSFER: 0.10,
    SOFT_CAP: 59, SOFT_WALLETS: 3, LIQ_MIN_USD: 1000,
    BANDS: [[80, 'CLEAN'], [60, 'OK'], [40, 'RISKY']],
    RUG_MIN_DROP: 0.40,
    HOPS: 3,
  };

  /* ---------- union-find ---------- */
  function UF(keys) {
    const p = new Map(keys.map(k => [k, k]));
    const find = x => { while (p.get(x) !== x) { p.set(x, p.get(p.get(x))); x = p.get(x); } return x; };
    const union = (a, b) => { if (p.has(a) && p.has(b)) { const ra = find(a), rb = find(b); if (ra !== rb) p.set(ra, rb); } };
    return { find, union, has: k => p.has(k) };
  }

  /* ---------- hub: CEX / wallets paying way too many wallets ---------- */
  function hubSet(holders, ctx) {
    const ex = root.SOI_EXCHANGES || {};
    const kids = new Map();
    for (const h of holders) for (const f of (ctx.chains[h.addr] || [h.funder]).filter(Boolean)) kids.set(f, (kids.get(f) || 0) + 1);
    const hub = new Set(Object.keys(ex));
    for (const [f, n] of kids) if (n >= C.HUB_KIDS) hub.add(f);
    for (const a in (ctx.cexFunded || {})) hub.add(a);
    return hub;
  }

  /* ---------- links between holders ---------- */
  function findLinks(H, ctx, hub) {
    const set = new Set(H.map(h => h.addr));
    const links = [], seen = new Set();
    const add = (a, b, kind, via, level = 'proven', hop = 1) => {
      if (!a || !b || a === b) return;
      const k = (a < b ? a + b : b + a) + kind;
      if (seen.has(k)) return; seen.add(k);
      links.push({ a, b, kind, via, level, hop });
    };
    const star = (g, kind, via, level, hop) => { const s = [...g].sort(); for (const b of s.slice(1)) add(s[0], b, kind, via, level, hop); };

    // direct: token transfers, or one holder funding another with SOL/BNB
    for (const h of H) {
      if (h.out && set.has(h.out)) add(h.addr, h.out, 'direct', 'token transfer');
      if (h.funder && set.has(h.funder)) add(h.addr, h.funder, 'direct', 'direct funding');
    }
    // funder: funding chains (up to 3 hops) meeting at the same non-hub wallet
    const byAnc = new Map();
    for (const h of H) {
      const ch = (ctx.chains[h.addr] || [h.funder]).filter(Boolean).slice(0, C.HOPS);
      for (let i = 0; i < ch.length; i++) {
        const a = ch[i];
        if (hub.has(a)) break;               // a CEX breaks the chain: CEXes pay everyone
        if (!byAnc.has(a)) byAnc.set(a, { ws: new Set(), hop: i + 1 });
        const e = byAnc.get(a); e.ws.add(h.addr); e.hop = Math.max(e.hop, i + 1);
      }
    }
    for (const [a, e] of byAnc) if (e.ws.size > 1) star(e.ws, e.hop === 1 ? 'funder' : 'funder' + e.hop, a, 'proven', e.hop);
    return links;
  }

  /* ---------- pack: ≥3 fresh wallets buying together with similar sizes ---------- */
  function findPacks(H) {
    const c = H.filter(h => !h.transferIn && h.fresh && h.buyUsd > 0 && h.ts && !h.devSide).sort((a, b) => a.ts - b.ts);
    const groups = []; let cur = null;
    for (const h of c) {
      if (!cur || h.ts - cur.ts > C.PACK_WINDOW_S) { cur = { ts: h.ts, ws: [] }; groups.push(cur); }
      cur.ws.push(h);
    }
    const out = [];
    for (const g of groups) {
      if (g.ws.length < C.PACK_MIN) continue;
      const v = g.ws.map(h => h.buyUsd).sort((a, b) => a - b), med = v[v.length >> 1];
      const ws = g.ws.filter(h => Math.abs(h.buyUsd - med) <= C.PACK_SPREAD * med).map(h => h.addr);
      if (ws.length >= C.PACK_MIN) out.push({ ts: g.ts, wallets: ws, medUsd: med });
    }
    return out;
  }

  /* ---------- operator = connected component ---------- */
  function operators(H, links, packs, circ) {
    const uf = UF(H.map(h => h.addr));
    for (const l of links) uf.union(l.a, l.b);
    for (const p of packs) for (const w of p.wallets.slice(1)) uf.union(p.wallets[0], w);
    const by = new Map();
    for (const h of H) { const r = uf.find(h.addr); if (!by.has(r)) by.set(r, []); by.get(r).push(h); }
    const proven = new Set(links.filter(l => l.level === 'proven').map(l => uf.find(l.a)));
    const kinds = new Map();
    for (const l of links) { const r = uf.find(l.a); if (!kinds.has(r)) kinds.set(r, new Set()); kinds.get(r).add(l.kind); }
    for (const p of packs) { const r = uf.find(p.wallets[0]); if (!kinds.has(r)) kinds.set(r, new Set()); kinds.get(r).add('pack'); }
    const ops = [];
    for (const [r, ws] of by) {
      ws.sort((a, b) => b.bal - a.bal);
      const level = ws.length === 1 ? null : proven.has(r) ? 'proven' : 'pack';
      const bal = ws.reduce((s, h) => s + h.bal, 0), share = circ ? bal / circ : 0;
      ops.push({ id: r, wallets: ws, bal, share, level, why: [...(kinds.get(r) || [])], weighted: share * (level === 'pack' ? C.PACK_WEIGHT : 1) });
    }
    ops.sort((a, b) => b.weighted - a.weighted);
    ops.forEach((o, i) => o.rank = i + 1);
    return ops;
  }

  /* ---------- price drop when q tokens are sold into an x*y=k pool ---------- */
  function dumpImpact(q, R) {
    if (!(q > 0)) return 0;
    if (!(R > 0)) return 1;
    return 1 - (R / (R + q)) ** 2;
  }

  function part(name, x, scale) {
    const [good, bad] = C.SCALE[scale || name];
    const k = x <= good ? 1 : x >= bad ? 0 : (bad - x) / (bad - good);
    return Math.round(C.WEIGHTS[name] * k * 10) / 10;
  }

  /* ---------- 0–100 score ---------- */
  function score(H, ops, circ, ctx, holdersTotal) {
    const big = ops[0] || { share: 0, weighted: 0, wallets: [], bal: 0 };
    const reserveOk = ctx.reserve > 0;
    const q = big.weighted && big.share ? big.bal * (big.weighted / big.share) : 0;
    const impact = reserveOk ? dumpImpact(q, ctx.reserve) : null;
    const sh = h => circ ? h.bal / circ : 0;
    const nonDev = H.filter(h => !h.devSide);
    const m = {
      operator: big.weighted, impact,
      virgin: nonDev.length ? nonDev.filter(h => h.fresh).length / nonDev.length : 0,
      transfer: H.filter(h => h.transferIn).reduce((s, h) => s + sh(h), 0),
      sniper: nonDev.filter(h => h.sniper && !h.sold).reduce((s, h) => s + sh(h), 0),
      concentration: H.slice(0, 20).reduce((s, h) => s + sh(h), 0),
    };
    const parts = {
      operator: impact != null ? part('operator', impact) : part('operator', m.operator, 'operator_share'),
      virgin: part('virgin', m.virgin), transfer: part('transfer', m.transfer),
      sniper: part('sniper', m.sniper), concentration: part('concentration', m.concentration),
    };
    const head = { wallets: H.length, operators: ops.length, bigShare: big.share, impact };
    if (holdersTotal != null && holdersTotal < C.MIN_HOLDERS) return { score: null, band: 'TOO_EARLY', parts, gates: [], m, head };

    const gates = [];
    const lone = big.wallets.length === 1 ? big.wallets[0] : null;
    const suspect = lone && (lone.devSide || lone.transferIn || lone.fresh);
    const thin = impact != null && impact >= C.GATE_IMPACT;
    if (thin && (!lone || suspect)) gates.push({ hard: true, t: `If the biggest cluster dumps, price nukes ${pc(impact)} (${pc(big.share)} of supply)` });
    if (nonDev.length >= C.GATE_VIRGIN_MIN && m.virgin >= C.GATE_VIRGIN) gates.push({ hard: true, t: `${pc(m.virgin)} of top holders are brand-new wallets` });
    if (m.transfer >= C.GATE_TRANSFER) gates.push({ hard: true, t: `${pc(m.transfer)} of supply was transferred in, not bought` });
    const hard = gates.length > 0;
    let total = Math.round(Object.values(parts).reduce((a, b) => a + b, 0));
    if (thin && lone && !suspect) gates.push({ t: `One solo holder can nuke price ${pc(impact)} because the pool is thin` });
    for (const o of ops) if (o.level === 'pack' || (o.level === 'proven' && o.wallets.length >= C.SOFT_WALLETS))
      gates.push({ t: `${o.level === 'pack' ? 'Pack' : 'Linked cluster'} of ${o.wallets.length} wallets holds ${pc(o.share)}` });
    if (ctx.liqUsd != null && ctx.liqUsd < C.LIQ_MIN_USD) gates.push({ t: 'Liquidity under $1,000' });
    if (gates.some(g => !g.hard)) total = Math.min(total, C.SOFT_CAP);
    const band = hard ? 'DANGER' : (C.BANDS.find(([lim]) => total >= lim) || [0, 'DANGER'])[1];
    return { score: total, band, parts, gates, m, head };
  }

  /* ---------- rug projection: every sus wallet dumps at once ---------- */
  function rugProjection(H, ops, circ, ctx, band) {
    if (band !== 'DANGER' || !(ctx.reserve > 0)) return null;
    const linked = new Set(ops.filter(o => o.wallets.length > 1).flatMap(o => o.wallets.map(h => h.addr)));
    const tests = [
      ['linked', h => linked.has(h.addr)], ['transfer', h => h.transferIn],
      ['fresh', h => h.fresh], ['bundle', h => !h.sold && (h.sniper || h.bundler)],
    ];
    const taken = new Set(), parts = []; let q = 0;
    for (const [kind, t] of tests) {
      const rows = H.filter(h => !taken.has(h.addr) && t(h));
      if (!rows.length) continue;
      const bal = rows.reduce((s, h) => s + h.bal, 0);
      parts.push({ kind, n: rows.length, share: circ ? bal / circ : 0 });
      rows.forEach(h => taken.add(h.addr)); q += bal;
    }
    if (!taken.size) return null;
    const drop = dumpImpact(q, ctx.reserve);
    return drop < C.RUG_MIN_DROP ? null : { drop, left: 1 - drop, parts, share: circ ? q / circ : 0 };
  }

  /* ---------- KOL side wallets and dev-side wallets ---------- */
  function sideWallets(H, ctx) {
    const out = [];
    for (const h of H) {
      const ch = (ctx.chains[h.addr] || [h.funder]).filter(Boolean).slice(0, C.HOPS);
      ch.some((a, i) => { const k = ctx.kols[a]; if (k && a !== h.addr) { out.push({ addr: h.addr, kol: k, kolAddr: a, hop: i + 1, bal: h.bal }); return true; } return false; });
    }
    return out;
  }
  function devLinked(H, ctx) {
    if (!ctx.creator) return [];
    const dev = new Set([ctx.creator, ...(ctx.chains[ctx.creator] || [])]);
    return H.filter(h => h.addr !== ctx.creator && ((ctx.chains[h.addr] || [h.funder]).filter(Boolean).slice(0, C.HOPS).some(a => dev.has(a)))).map(h => h.addr);
  }

  const pc = x => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';

  /* ---------- run everything ---------- */
  function analyze(all, ctx) {
    const infraBal = all.filter(h => h.infra).reduce((s, h) => s + h.bal, 0);
    const circ = Math.max(0, (ctx.supply || 0) - infraBal) || all.filter(h => !h.infra).reduce((s, h) => s + h.bal, 0);
    const H = all.filter(h => !h.infra && h.bal > 0 && (!circ || h.bal / circ >= C.DUST)).sort((a, b) => b.bal - a.bal).slice(0, C.TOP);
    const hub = hubSet(H, ctx);
    const devSet = new Set(devLinked(H, ctx));
    H.forEach(h => { if (devSet.has(h.addr)) h.devSide = true; });
    const links = findLinks(H, ctx, hub);
    const packs = findPacks(H);
    const ops = operators(H, links, packs, circ);
    const sc = score(H, ops, circ, ctx, ctx.holderCount);
    const rug = rugProjection(H, ops, circ, ctx, sc.band);
    return { C, circ, H, links, packs, ops, ...sc, rug, side: sideWallets(H, ctx), devLinked: [...devSet] };
  }

  root.SoiEngine = { C, analyze, dumpImpact, findLinks, findPacks, operators, score, rugProjection, sideWallets, UF };
  if (typeof module !== 'undefined') module.exports = root.SoiEngine;
})(typeof window !== 'undefined' ? window : globalThis);
