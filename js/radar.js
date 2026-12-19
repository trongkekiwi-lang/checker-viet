/* Degen Eye radar — market momentum signal shared by the hot board, token report and watchlist.
 * Ported from fdv.lol (MIT, build23w): explainable GOOD / WATCH / WEAK from turnover, liquidity,
 * momentum and activity. Input is a DexScreener-shaped pair, so every tool can call it. */
const RADAR = {
  W: { volume: 0.35, liquidity: 0.25, momentum: 0.20, activity: 0.20 },
  BUY: { liq: 2500, vol24: 50000, change1h: 0 },
  FDV_LIQ: 50,                                      // fdv/liq above this = thin pool for its size
  HRS: { m5: 1 / 12, h1: 1, h6: 6, h24: 24 },
};
const rClamp = (x, a, b) => Math.max(a, Math.min(b, x));
const rNum = v => Number.isFinite(+v) ? +v : NaN;
const rFirst = (...v) => v.map(rNum).find(Number.isFinite);

/* scale a partial window (e.g. 1h volume on the hot board) up to 24h when 24h is missing */
function radar24(obj, pick) {
  if (!obj) return NaN;
  const d = pick(obj.h24); if (Number.isFinite(d)) return d;
  for (const k of ['h6', 'h1', 'm5']) { const v = pick(obj[k]); if (Number.isFinite(v)) return v * 24 / RADAR.HRS[k]; }
  return NaN;
}

function radarScore(p) {
  if (!p) return null;
  const liq = rFirst(p.liquidity?.usd, p.liquidityUsd);
  const vol24 = radar24(p.volume, rNum);
  const fdv = rFirst(p.fdv, p.marketCap);
  const tx = radar24(p.txns, t => t ? (+t.buys || 0) + (+t.sells || 0) : NaN);
  if (!Number.isFinite(liq) || !Number.isFinite(vol24)) return null;
  const c = p.priceChange || {}, ch1 = rFirst(c.h1) || 0, ch6 = rFirst(c.h6) || 0, ch24 = rFirst(c.h24) || 0;

  const turnover = vol24 / Math.max(liq, 1);
  const nVol = rClamp((turnover - 0.2) / (1.5 - 0.2), 0, 1);
  const nLiq = rClamp(Math.log10(Math.max(liq, 1) + 1) / 6, 0, 1);
  const mom = rClamp((ch1 + ch6 + ch24) / 100, -1, 1);
  const nMom = rClamp(((mom > 0 ? mom : mom * 0.5) + 1) / 2, 0, 1);
  const txPerM = (Number.isFinite(tx) ? tx : 0) / Math.max(1, (fdv || 0) / 1e6);
  const nAct = rClamp((txPerM - 30) / (200 - 30), 0, 1);

  let score = RADAR.W.volume * nVol + RADAR.W.liquidity * nLiq + RADAR.W.momentum * nMom + RADAR.W.activity * nAct;
  const thin = liq > 0 && fdv / Math.max(liq, 1) > RADAR.FDV_LIQ;
  if (thin) score -= 0.10;
  score = rClamp(score, 0, 1);

  let rec, why;
  if (score >= 0.5 && liq >= RADAR.BUY.liq && vol24 >= RADAR.BUY.vol24 && ch1 > RADAR.BUY.change1h) {
    rec = 'GOOD'; why = ['Strong volume, liquidity and momentum mix'];
    if (ch1 > 0) why.push(`Pumping ${ch1.toFixed(1)}% in the last hour`);
    if (ch24 > 0) why.push('Green on the day');
    if (turnover >= 1) why.push(`Volume is ${turnover.toFixed(1)}x the pool, money is rotating`);
  } else if (score >= 0.40) {
    rec = 'WATCH'; why = ['Decent numbers, not a clean setup yet'];
    if (ch1 < 0) why.push(`Dipping ${ch1.toFixed(1)}% this hour, entry risk`);
    if (thin) why.push('Pool is thin for this market cap');
  } else {
    rec = 'WEAK'; why = ['Weak volume, liquidity and momentum mix'];
    if (ch24 < 0) why.push('Red on the day');
    if (liq < 25000) why.push('Thin liquidity, exits will hurt');
    if ((tx || 0) < 500 && turnover < 0.25) why.push('Barely anyone trading');
    else if ((tx || 0) < 1500) why.push('Trading is slow');
    if (thin) why.push('Pool is thin for this market cap');
  }
  return { score, rec, why, n: { nVol, nLiq, nMom, nAct }, turnover, txPerM, thin };
}

const RADAR_COL = { GOOD: 'var(--grn)', WATCH: 'var(--yel)', WEAK: 'var(--red)' };
/* small chip used in tables and lists */
function radarChip(p) {
  const r = p && p.rec ? p : radarScore(p); if (!r) return '';
  return `<span class="rchip r-${r.rec.toLowerCase()}" title="Radar ${Math.round(r.score * 100)}/100 · ${esc(r.why.join(' · '))}">${r.rec}</span>`;
}
/* full breakdown used in the token report */
function radarBlock(p) {
  const r = radarScore(p); if (!r) return '';
  const bar = (lab, v, hint) => `<div><span>${lab}</span><b>${Math.round(v * 100)}</b><i><b style="width:${Math.round(v * 100)}%;background:${v >= .6 ? 'var(--grn)' : v >= .35 ? 'var(--yel)' : 'var(--red)'}"></b></i><small class="mute">${hint}</small></div>`;
  return `<div class="radar"><div class="rhead"><span class="rchip r-${r.rec.toLowerCase()}">${r.rec}</span><b>Radar ${Math.round(r.score * 100)}/100</b><small class="mute">momentum signal, not a safety check</small></div>
    <div class="bars rbars">${bar('Volume', r.n.nVol, `${r.turnover.toFixed(2)}x pool / day`)}${bar('Liquidity', r.n.nLiq, usd(p.liquidity?.usd))}${bar('Momentum', r.n.nMom, '1h + 6h + 24h')}${bar('Activity', r.n.nAct, `${Math.round(r.txPerM)} tx per $1M mcap`)}</div>
    <ul class="checks">${r.why.map(w => `<li class="${r.rec === 'GOOD' ? 'g' : r.rec === 'WATCH' ? 'w' : 'b'}">${esc(w)}</li>`).join('')}</ul></div>`;
}
