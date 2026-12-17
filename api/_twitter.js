// twitterapi.io: lấy bài mới nhất trên X về token rồi tự phân tích (không cần AI).
// TWITTERAPI_IO_KEY có thể chứa nhiều key, cách nhau bởi dấu phẩy; key nào hết lượt thì chuyển key sau.

const twKeys = () => String(process.env.TWITTERAPI_IO_KEY || '').split(/[\s,]+/).filter(Boolean);
let twIdx = 0;

async function withTimeout(p, ms) {
  let t; const to = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); });
  try { return await Promise.race([p, to]); } finally { clearTimeout(t); }
}

/* Gói free của twitterapi.io chỉ cho khoảng 1 lệnh / 5 giây mỗi key, nên mỗi trang dùng một key khác (xoay vòng).
 * Key bị 429 thì thử key sau; tất cả đều 429 thì đợi 5,5 giây rồi thử lại một lần. Key sai (401/403) bị bỏ qua. */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const badKeys = new Set();
async function twFetch(u) {
  let last = '';
  for (let round = 0; round < 2; round++) {
    const keys = twKeys().filter(k => !badKeys.has(k));
    if (!keys.length) break;
    for (let n = 0; n < keys.length; n++) {
      const i = twIdx++ % keys.length, k = keys[i];
      const r = await withTimeout(fetch(u, { headers: { 'X-API-Key': k } }), 15000);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.status !== 'error') return j;
      last = `twitterapi.io: ${r.status} ${String(j.msg || j.message || '').slice(0, 100)}`;
      if (r.status === 401 || r.status === 403) badKeys.add(k);
      else if (r.status < 500 && r.status !== 429 && r.status !== 402) throw new Error(last);
    }
    await sleep(5500);
  }
  throw new Error(last || 'twitterapi.io: không có key dùng được');
}

const STOP = new Set(("the a an and or to of in on for is are was it this that with be at by from as i you we they he she my your our just now will can not no so if but all up get got im its me more one out new what when who how why do does did has have had been than then them there their about into over very much like go going still buy sell ca mcap market cap solana sol pump fun pumpfun token coin crypto https http amp rt via dont lets x").split(' '));
const BASE58 = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;
const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);
const otherCa = (x, ca) => (x.text.match(BASE58) || []).some(a => a !== ca && a.length >= 40);

function analyze(rows, ca, sym) {
  const now = Date.now(), symL = (sym || '').toLowerCase();
  const d24 = rows.filter(x => now - x.t < 864e5), d1 = rows.filter(x => now - x.t < 36e5);
  const authors = new Set(rows.map(x => x.handle));
  const shill = rows.filter(x => otherCa(x, ca));
  const brag = rows.filter(x => /\b\d{2,4}\s?x\b|\bx\d{2,4}\b|entry|called|入场|倍/i.test(x.text));
  const signal = rows.filter(x => /channel|join|group|signal|vip|t\.me|telegram|群|频道/i.test(x.text));
  const zh = rows.filter(x => x.lang === 'zh' || /[一-鿿]/.test(x.text));
  const cnt = {};
  for (const x of rows) {
    const seen = new Set();
    x.text.toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(BASE58, ' ').replace(/@\w+/g, ' ').replace(/[^\p{L}\p{N}#$ ]+/gu, ' ').split(/\s+/).forEach(w => {
      w = w.replace(/^[$#]+/, '');
      if (w.length < 3 || STOP.has(w) || w === symL || /^\d/.test(w) || seen.has(w)) return;
      seen.add(w); cnt[w] = (cnt[w] || 0) + 1;
    });
  }
  const words = Object.entries(cnt).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w]) => w);
  const ment = {};
  rows.forEach(x => (x.text.match(/@\w{2,15}/g) || []).forEach(m => { ment[m] = (ment[m] || 0) + 1; }));
  const tagged = Object.entries(ment).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([m]) => m);
  const views24 = d24.reduce((s, x) => s + x.views, 0);
  const pc = a => rows.length ? Math.round(a.length / rows.length * 100) : 0;
  const big = [...new Map(rows.filter(x => x.followers >= 5000 && !otherCa(x, ca)).sort((a, b) => b.followers - a.followers).map(x => [x.handle, x])).values()].slice(0, 5);
  const spanH = rows.length ? Math.max(0.25, (now - rows[rows.length - 1].t) / 36e5) : 0;
  const perH = rows.length ? rows.length / spanH : 0;            // số bài mỗi giờ, ước từ khoảng thời gian của các bài lấy được
  const buzz = d24.length === 0 ? 'không có' : perH < 0.3 ? 'thấp' : perH < 2 ? 'vừa' : perH < 12 ? 'cao' : 'rất cao';
  const spanTxt = spanH < 1 ? Math.max(1, Math.round(spanH * 60)) + ' phút' : spanH < 48 ? Math.round(spanH) + ' giờ' : Math.round(spanH / 24) + ' ngày';
  const parts = [];
  if (!rows.length) parts.push(`Không tìm thấy bài nào nhắc tới $${sym} hay CA trên X gần đây.`);
  else {
    parts.push(`${rows.length} bài gần nhất chỉ trong ${spanTxt} (khoảng ${perH >= 10 ? Math.round(perH) : perH.toFixed(1)} bài mỗi giờ), từ ${authors.size} tài khoản khác nhau, ${fmt(rows.reduce((t, x) => t + x.views, 0))} lượt xem.`);
    if (words.length) parts.push(`Từ khoá hay gặp: ${words.slice(0, 5).join(', ')}.`);
    if (brag.length) parts.push(`${pc(brag)}% bài là khoe lãi hoặc gọi kèo.`);
    if (big.length) parts.push(`Tài khoản lớn nhất nhắc tới: @${big[0].handle} (${fmt(big[0].followers)} follow).`);
    if (tagged.length) parts.push(`Hay được gắn thẻ: ${tagged.join(', ')}.`);
  }
  const flags = [];
  if (pc(shill) >= 25) flags.push(`${pc(shill)}% bài dùng ké $${sym} để quảng cáo token khác`);
  if (pc(signal) >= 25) flags.push(`${pc(signal)}% bài đến từ kênh gọi kèo, nhóm VIP`);
  if (rows.length >= 10 && authors.size / rows.length < 0.4) flags.push('Ít tài khoản đăng lặp lại nhiều lần, có thể là bot');
  return {
    summary: parts.join(' '), narrative: words.slice(0, 5), buzz, red_flags: flags,
    stats: { perH: Math.round(perH * 10) / 10, posts: rows.length, posts24h: d24.length, posts1h: d1.length, authors: authors.size, views24, newest: rows[0]?.t || 0, withCa: rows.filter(x => x.text.includes(ca)).length, zh: pc(zh), brag: pc(brag), shill: pc(shill) },
    kols: big.map(x => ({ handle: x.handle, followers: x.followers, gist: x.text.slice(0, 140) })),
  };
}

async function viaTwitterApi({ ca, sym }) {
  if (!twKeys().length) return null;
  const u = new URL('https://api.twitterapi.io/twitter/tweet/advanced_search');
  u.searchParams.set('query', `(${ca}${sym && sym.length >= 2 ? ` OR $${sym}` : ''}) -filter:retweets`);
  u.searchParams.set('queryType', 'Latest');
  const tweets = [];
  for (let page = 0; page < 3; page++) {               // tối đa ~60 bài (3 trang, mỗi trang một key), khoảng $0.01 mỗi lần soi
    const j = await twFetch(u);
    tweets.push(...(j.tweets || []));
    if (!j.has_next_page || !j.next_cursor) break;
    u.searchParams.set('cursor', j.next_cursor);
  }
  const seen = new Set();
  const rows = tweets.filter(t => t && !seen.has(t.id) && seen.add(t.id)).map(t => ({
    handle: t.author?.userName || '', followers: +t.author?.followers || 0, lang: t.lang || '',
    text: String(t.text || '').slice(0, 400), url: t.url || (t.author?.userName && t.id ? `https://x.com/${t.author.userName}/status/${t.id}` : ''),
    t: Date.parse(t.createdAt) || 0, likes: +t.likeCount || 0, rts: +t.retweetCount || 0, views: +t.viewCount || 0,
  })).sort((a, b) => b.t - a.t);
  const sc = x => x.likes * 3 + x.rts * 5 + x.views / 50 + Math.log10(1 + x.followers) * 5;
  const posts = rows.filter(x => !otherCa(x, ca)).sort((a, b) => sc(b) - sc(a)).slice(0, 6).map(x => ({ ...x, text: x.text.slice(0, 220) }));
  return { source: 'twitterapi', ...analyze(rows, ca, sym), posts };
}

module.exports = { viaTwitterApi, twFetch, twKeys };
