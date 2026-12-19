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
const phSpan = (sym, cls = 'ph2') => `<span class="${cls}" style="--h:${phHue(sym)}">${initials(sym)}</span>`;
function tokLogo(chain, ca, src, sym, cls = 'ph2', lazy = true) {
  const alts = [...new Set([src, DS_ICON(chain, ca)].filter(Boolean))];
  if (!alts.length) return phSpan(sym, cls);
  return `<img src="${esc(alts[0])}" alt="" ${lazy ? 'loading="lazy" ' : ''}referrerpolicy="no-referrer" data-alt="${esc(alts.slice(1).join('|'))}" data-sym="${esc(sym || '?')}" data-cls="${cls}" onerror="logoErr(this)">`;
}
function logoErr(el) {
  const a = (el.dataset.alt || '').split('|').filter(Boolean);
  if (a.length) { el.dataset.alt = a.slice(1).join('|'); el.src = a[0]; return; }
  const t = document.createElement('template'); t.innerHTML = phSpan(el.dataset.sym, el.dataset.cls); el.replaceWith(t.content.firstChild);
}
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '#';
