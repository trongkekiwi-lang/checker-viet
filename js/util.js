/* Degen Eye util — shared helpers: DOM, storage, number formatting */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ld = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const sv = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;

function toast(t) {
  const e = $('#toast'); e.textContent = t; e.classList.add('on');
  clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 2400);
}
async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast('Copied'); } catch (e) { toast('Copy failed'); }
}

/* numbers */
const num = (n, d = 2) => {
  n = +n; if (!isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(d) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(d) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(a < 10 ? Math.min(d, 2) : 0);
};
const usd = n => (n === null || n === undefined || n === '' || !isFinite(+n)) ? '–' : (+n < 0 ? '-$' + num(-n) : '$' + num(n));
const price = p => {
  p = +p; if (!isFinite(p) || !p) return '–';
  if (p >= 1) return '$' + p.toFixed(p >= 100 ? 0 : 3);
  const m = p.toFixed(20).match(/^0\.(0*)(\d{1,4})/); if (!m) return '$' + p;
  const z = m[1].length; return z >= 4 ? `$0.0<sub>${z}</sub>${m[2]}` : '$0.' + m[1] + m[2];
};
const priceTxt = p => price(p).replace(/<sub>(\d+)<\/sub>/, '{$1}');
const pct = v => { v = +v; if (!isFinite(v)) return '<span class="mute">–</span>'; return `<span class="${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? '+' : ''}${v.toFixed(Math.abs(v) >= 100 ? 0 : 1)}%</span>`; };
const pc = (x, d) => isFinite(+x) ? (x * 100).toFixed(d ?? (Math.abs(x) < 0.1 ? 1 : 0)) + '%' : '–';
const age = ts => {
  if (!ts) return '–'; const m = (Date.now() - ts) / 6e4;
  if (m < 60) return Math.max(1, m | 0) + 'm'; const h = m / 60;
  if (h < 48) return (h | 0) + 'h'; const d = h / 24;
  if (d < 60) return (d | 0) + 'd'; return (d / 30 | 0) + 'mo';
};
const short = a => a ? a.slice(0, 4) + '…' + a.slice(-4) : '';
const isEvm = a => /^0x[0-9a-fA-F]{40}$/.test(a);
const isSol = a => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a);
const same = (a, b) => !!a && !!b && (isEvm(a) ? a.toLowerCase() === b.toLowerCase() : a === b);
const initials = s => esc((s || '?').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || '?');
/* token logo with fallbacks: the source we have → DexScreener's token icon → a colored initials badge */
const DS_ICON = (chain, ca) => ca ? `https://dd.dexscreener.com/ds-data/tokens/${chain || (isEvm(ca) ? 'bsc' : 'solana')}/${isEvm(ca) ? ca.toLowerCase() : ca}.png` : '';
const phHue = s => { let h = 0; for (const c of String(s || '?')) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
const phSpan = (sym, cls = 'ph2', chain = '', ca = '') => `<span class="${cls}" style="--h:${phHue(sym)}"${ca ? ` data-lg="${esc((chain || (isEvm(ca) ? 'bsc' : 'solana')) + '|' + ca)}"` : ''}>${initials(sym)}</span>`;
/* logo cache: ca -> url ('' = looked up, nothing found) */
const LOGO = (() => { try { return JSON.parse(localStorage.getItem('soi.logo') || '{}'); } catch (e) { return {}; } })();
const LOGO_SAVE = () => { try { const k = Object.keys(LOGO); if (k.length > 600) k.slice(0, k.length - 600).forEach(x => delete LOGO[x]); localStorage.setItem('soi.logo', JSON.stringify(LOGO)); } catch (e) {} };
function tokLogo(chain, ca, src, sym, cls = 'ph2', lazy = true) {
  if (src && ca && !LOGO[ca]) LOGO[ca] = src;
  const alts = [...new Set([src, ca && LOGO[ca], DS_ICON(chain, ca)].filter(Boolean))];
  if (!alts.length) return phSpan(sym, cls, chain, ca);
  return `<img src="${esc(alts[0])}" alt="" ${lazy ? 'loading="lazy" ' : ''}referrerpolicy="no-referrer" data-alt="${esc(alts.slice(1).join('|'))}" data-sym="${esc(sym || '?')}" data-cls="${cls}" data-ch="${esc(chain || '')}" data-ca="${esc(ca || '')}" onerror="logoErr(this)">`;
}
function logoErr(el) {
  const a = (el.dataset.alt || '').split('|').filter(Boolean);
  if (a.length) { el.dataset.alt = a.slice(1).join('|'); el.src = a[0]; return; }
  const t = document.createElement('template'); t.innerHTML = phSpan(el.dataset.sym, el.dataset.cls, el.dataset.ch, el.dataset.ca); el.replaceWith(t.content.firstChild);
  queueLogos();
}
/* Find real logos for every badge on the page: DexScreener first, then GeckoTerminal, batched by chain */
const LG_NET = { solana: 'solana', bsc: 'bsc', base: 'base', ethereum: 'eth', eth: 'eth', arbitrum: 'arbitrum', polygon: 'polygon_pos' };
let logoT = 0;
const logoTried = new Set();
function queueLogos() { clearTimeout(logoT); logoT = setTimeout(resolveLogos, 250); }
async function resolveLogos() {
  const spans = [...document.querySelectorAll('span[data-lg]')];
  const want = {};
  for (const sp of spans) {
    const [ch, ca] = sp.dataset.lg.split('|');
    if (LOGO[ca]) { swapLogo(sp, LOGO[ca]); continue; }
    if (logoTried.has(ca)) continue;
    (want[ch] = want[ch] || new Set()).add(ca);
  }
  for (const [ch, set] of Object.entries(want)) {
    const all = [...set]; all.forEach(a => logoTried.add(a));
    for (let i = 0; i < all.length; i += 30) {
      const part = all.slice(i, i + 30);
      try {
        const r = await fetch(`https://api.dexscreener.com/tokens/v1/${ch}/${part.join(',')}`);
        if (r.ok) for (const p of await r.json()) { const u = p.info?.imageUrl, a = p.baseToken?.address; if (u && a) { const k = part.find(x => x.toLowerCase() === a.toLowerCase()); if (k) LOGO[k] = u; } }
      } catch (e) {}
      const left = part.filter(a => !LOGO[a]);
      if (left.length && LG_NET[ch]) try {
        const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/${LG_NET[ch]}/tokens/multi/${left.join(',')}`);
        if (r.ok) for (const x of (await r.json()).data || []) { const u = x.attributes?.image_url, a = x.attributes?.address; if (u && a && !/missing/i.test(u)) { const k = left.find(y => y.toLowerCase() === a.toLowerCase()); if (k) LOGO[k] = u; } }
      } catch (e) {}
    }
  }
  LOGO_SAVE();
  document.querySelectorAll('span[data-lg]').forEach(sp => { const ca = sp.dataset.lg.split('|')[1]; if (LOGO[ca]) swapLogo(sp, LOGO[ca]); });
}
function swapLogo(sp, url) {
  const [ch, ca] = sp.dataset.lg.split('|');
  const img = document.createElement('img');
  img.src = url; img.alt = ''; img.referrerPolicy = 'no-referrer';
  img.dataset.alt = ''; img.dataset.sym = sp.textContent; img.dataset.cls = sp.className; img.dataset.ch = ch; img.dataset.ca = ca;
  img.onerror = () => { delete LOGO[ca]; logoTried.add(ca); LOGO_SAVE(); const t = document.createElement('template'); t.innerHTML = `<span class="${img.dataset.cls}" style="--h:${phHue(img.dataset.sym)}">${esc(img.dataset.sym)}</span>`; img.replaceWith(t.content.firstChild); };
  sp.replaceWith(img);
}
if (typeof MutationObserver !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(ms => { if (ms.some(m => m.addedNodes.length)) { if (document.querySelector('span[data-lg]')) queueLogos(); } }).observe(document.body, { childList: true, subtree: true });
  queueLogos();
});
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '#';
