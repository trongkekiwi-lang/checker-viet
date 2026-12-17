// soi. Call out tự làm: đọc bài gọi kèo trên X (twitterapi.io), tách CA, rồi tính token đã x bao nhiêu từ lúc gọi.
// Không cần nguồn call out của bên thứ ba:
//   1. Bài trên X: tài khoản KOL (danh sách ví KOL của GMGN + ví công khai) và mọi bài có link pump.fun / dexscreener / gmgn / axiom
//      với ít nhất vài lượt thích.
//   2. CA: lấy từ chữ trong bài và từ link.
//   3. Giá: DexScreener (giá và vốn hoá hiện tại), GeckoTerminal (nến 15 phút) để biết giá đúng lúc bài được đăng và đỉnh sau đó.
// Kết quả được giữ trong bộ nhớ của hàm (lần sau chỉ hỏi X các bài mới) và trên CDN của Vercel vài phút.
// Biến môi trường: TWITTERAPI_IO_KEY (bắt buộc), GMGN_API_KEY (không bắt buộc).
const crypto = require('crypto');
const { twFetch, twKeys } = require('./_twitter.js');

const DS = 'https://api.dexscreener.com';
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana/pools';
const GMGN = 'https://openapi.gmgn.ai';
const WINDOW = 7 * 864e5;            // giữ call trong 7 ngày
const B58 = /(?:^|[^1-9A-HJ-NP-Za-km-z])([1-9A-HJ-NP-Za-km-z]{32,44})(?![1-9A-HJ-NP-Za-km-z])/g;
const SKIP = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
// ví công khai của vài KOL, nguồn solana-alpha-tracker (MIT)
const KNOWN = { blknoiz06: ['AVAZvHLR2PcWpDf8BXY4rVxNHYRBytycHkcB5z5QNXYm'], cented7: ['CyaE1VxvBrahnPWkqm5VsdCvyS2QmNht2UFrKJHga54o'], cupseyy: ['suqh5sHtr8HyJ7q8scBimULPkPpA557prMG47xCHQfK', '2fg5QD1eD7rzNNCsvnhmXFm5hqNgwTTG8p7kQ6f3rx6f'], euris_jt: ['DfMxre4cKmvogbLrPigxmibVTTQDuzjdXojWzjCXXhzj'], orangie: ['96sErVjEN7LNJ6Uvj63bdRWZxNuBngj56fnT9biHLKBf', '26kZ9rg8Y5pd4j1tdT4cbT8BQRu5uDbXkaVs3L5QasHy'], frankdegods: ['CRVidEDtEUTYZisCxBZkpELzhQc9eauMLR3FWg74tReL'], moneymaykah: ['2CXbN6nuTTb4vCrtYM89SfQHMMKGPAW4mvFe6Ht4Yo6z'], latuche95: ['GJA1HEbxGnqBhBifH9uQauzXSB53to5rhDrzmKxhSU65'], thedefiape: ['ExKCuoAzJCgCVjU3CvNoL8vVrdESTWkx3ubj6rQXwQM4'] };

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJ(u, opt = {}, ms = 12000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(u, { ...opt, signal: ac.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); } finally { clearTimeout(t); }
}

/* bộ nhớ giữa các lần gọi khi hàm còn ấm */
const MEM = global.__soiX || (global.__soiX = { tweets: new Map(), lastKol: 0, lastUrl: 0, roster: null, rosterAt: 0, candles: new Map(), ds: new Map(), px: new Map(), gtHold: 0 });

/* danh sách KOL: handle → ví, từ luồng giao dịch KOL của GMGN cộng ví công khai */
async function roster() {
  if (MEM.roster && Date.now() - MEM.rosterAt < 36e5) return MEM.roster;
  const m = {}, fans = {};
  for (const [h, ws] of Object.entries(KNOWN)) m[h] = ws.slice();
  const key = process.env.GMGN_API_KEY || 'gmgn_bae11b48b067a8dfd5cf35fb9b3f743d';
  for (const p of ['/v1/user/kol', '/v1/user/smartmoney']) {
    try {
      const u = `${GMGN}${p}?chain=sol&limit=200&timestamp=${Math.floor(Date.now() / 1000)}&client_id=${crypto.randomUUID()}`;
      const d = await getJ(u, { headers: { 'X-APIKEY': key } });
      for (const x of d?.data?.list || []) {
        const h = (x.maker_info?.twitter_username || '').toLowerCase(); if (!h || !x.maker) continue;
        (m[h] = m[h] || []).includes(x.maker) || m[h].push(x.maker);
        fans[h] = (fans[h] || 0) + 1;
      }
    } catch (e) { /* GMGN lỗi thì dùng danh sách sẵn */ }
  }
  // KOL giao dịch nhiều nhất lên đầu để được hỏi X trước
  const order = Object.keys(m).sort((a, b) => (fans[b] || 0) - (fans[a] || 0) || (KNOWN[b] ? 1 : 0) - (KNOWN[a] ? 1 : 0));
  MEM.roster = { m, order }; MEM.rosterAt = Date.now();
  return MEM.roster;
}

/* CA trong một bài: chữ trong bài, link đã mở rộng */
function extract(t) {
  const out = new Map();   // addr → 'token' | 'pair'
  const urls = ((t.entities && t.entities.urls) || []).map(u => u.expanded_url || u.url || '');
  for (const u of urls) {
    let m;
    if ((m = u.match(/pump\.fun\/(?:coin\/)?([1-9A-HJ-NP-Za-km-z]{32,44})/))) out.set(m[1], 'token');
    else if ((m = u.match(/gmgn\.ai\/sol\/token\/(?:\w+_)?([1-9A-HJ-NP-Za-km-z]{32,44})/))) out.set(m[1], 'token');
    else if ((m = u.match(/(?:jup\.ag|birdeye\.so|solscan\.io|photon-sol\.tinyastro\.io)\/[^\s]*?([1-9A-HJ-NP-Za-km-z]{32,44})/))) out.set(m[1], 'token');
    else if ((m = u.match(/dexscreener\.com\/solana\/([1-9A-HJ-NP-Za-km-z]{32,44})/i))) out.set(m[1], out.get(m[1]) || 'pair');
    else if ((m = u.match(/axiom\.trade\/meme\/([1-9A-HJ-NP-Za-km-z]{32,44})/))) out.set(m[1], out.get(m[1]) || 'pair');
  }
  const txt = String(t.text || '').replace(/https?:\/\/\S+/g, ' ');
  let m; B58.lastIndex = 0;
  while ((m = B58.exec(txt))) if (!out.has(m[1])) out.set(m[1], 'token');
  for (const k of [...out.keys()]) if (SKIP.has(k)) out.delete(k);
  return out;
}

function row(t, via) {
  const a = t.author || {};
  return {
    id: String(t.id), via, handle: a.userName || '', name: a.name || a.userName || '', avatar: a.profilePicture || '', followers: +a.followers || 0,
    verified: !!(a.isBlueVerified || a.verified), t: Date.parse(t.createdAt) || 0, text: String(t.text || '').slice(0, 400),
    url: t.url || (a.userName ? `https://x.com/${a.userName}/status/${t.id}` : ''), likes: +t.likeCount || 0, rts: +t.retweetCount || 0, views: +t.viewCount || 0,
    reply: !!t.isReply, cas: [...extract(t)],
  };
}

async function search(query, pages) {
  const u = new URL('https://api.twitterapi.io/twitter/tweet/advanced_search');
  u.searchParams.set('query', query); u.searchParams.set('queryType', 'Latest');
  const out = [];
  for (let p = 0; p < pages; p++) {
    const j = await twFetch(u);
    out.push(...(j.tweets || []));
    if (!j.has_next_page || !j.next_cursor) break;
    u.searchParams.set('cursor', j.next_cursor);
  }
  return out;
}

/* lấy bài mới từ X; lần đầu lấy 3 ngày, các lần sau chỉ lấy từ lần trước */
async function refreshTweets(R) {
  const now = Math.floor(Date.now() / 1000), errs = [];
  const since = last => `since_time:${Math.max(last || 0, now - 3 * 86400) - 60}`;
  // 1. bài của KOL trong danh sách (chia nhóm 14 tài khoản cho vừa độ dài câu tìm kiếm)
  const hs = R.order.slice(0, 42);
  const kolJobs = [];
  for (let i = 0; i < hs.length; i += 14) kolJobs.push(`(${hs.slice(i, i + 14).map(h => 'from:' + h).join(' OR ')}) -filter:retweets ${since(MEM.lastKol)}`);
  // 2. bài có link token, có người tương tác
  const urlQ = `(url:pump.fun OR url:dexscreener.com OR url:gmgn.ai OR url:axiom.trade) min_faves:5 -filter:retweets ${since(MEM.lastUrl)}`;
  let ok = 0;
  for (const q of kolJobs) {
    try { (await search(q, MEM.lastKol ? 1 : 2)).forEach(t => MEM.tweets.set(String(t.id), row(t, 'kol'))); ok++; } catch (e) { errs.push(e.message); }
  }
  if (ok) MEM.lastKol = now;
  try { (await search(urlQ, MEM.lastUrl ? 2 : 6)).forEach(t => { if (!MEM.tweets.has(String(t.id))) MEM.tweets.set(String(t.id), row(t, 'link')); }); MEM.lastUrl = now; } catch (e) { errs.push(e.message); }
  const cut = Date.now() - WINDOW;
  for (const [k, v] of MEM.tweets) if (v.t < cut || !v.cas.length) MEM.tweets.delete(k);
  return errs;
}

/* DexScreener: thông tin token; địa chỉ là pool thì đổi sang token */
async function resolve(addrs) {
  const need = addrs.filter(a => { const c = MEM.ds.get(a); return !c || Date.now() - c.at > 6e4; });
  const pairsOf = {};
  for (let i = 0; i < need.length; i += 30) {
    const chunk = need.slice(i, i + 30);
    const L = await getJ(`${DS}/tokens/v1/solana/${chunk.join(',')}`).catch(() => []);
    for (const p of L || []) (pairsOf[p.baseToken?.address] = pairsOf[p.baseToken?.address] || []).push(p);
    const miss = chunk.filter(a => !pairsOf[a]);
    if (miss.length) {
      const d = await getJ(`${DS}/latest/dex/pairs/solana/${miss.slice(0, 30).join(',')}`).catch(() => null);
      for (const p of d?.pairs || []) MEM.ds.set(p.pairAddress, { at: Date.now(), alias: p.baseToken?.address });
    }
    for (const a of chunk) if (pairsOf[a]) MEM.ds.set(a, { at: Date.now(), pairs: pairsOf[a] });
      else if (!MEM.ds.get(a)?.alias) MEM.ds.set(a, { at: Date.now(), none: true });
  }
  // pool → token: đọc lại token đó
  const alias = [...new Set(addrs.map(a => MEM.ds.get(a)?.alias).filter(Boolean))].filter(a => !MEM.ds.get(a)?.pairs);
  if (alias.length) await resolve(alias);
}

/* nến 15 phút của pool, giữ 10 phút. GeckoTerminal giới hạn chặt theo IP, nên giãn 2,5 giây và dừng ngay khi bị 429 */
let gtLast = 0;
async function candles(pool) {
  const c = MEM.candles.get(pool);
  if (c && Date.now() - c.at < 6e5) return c.list;
  if (Date.now() < MEM.gtHold) throw new Error('429');
  const wait = gtLast + 2500 - Date.now(); if (wait > 0) await sleep(wait);
  gtLast = Date.now();
  let d;
  try { d = await getJ(`${GT}/${pool}/ohlcv/minute?aggregate=15&limit=1000&currency=usd`, {}, 8000); }
  catch (e) { if (e.message === '429') MEM.gtHold = Date.now() + 65000; throw e; }
  const list = (d?.data?.attributes?.ohlcv_list || []).map(r => r.map(Number)).sort((a, b) => a[0] - b[0]);   // [t, o, h, l, c, v]
  MEM.candles.set(pool, { at: Date.now(), list });
  return list;
}

function pickPool(pairs, tMs) {
  const by = [...pairs].sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  const main = by[0];
  const before = by.filter(p => p.pairCreatedAt && p.pairCreatedAt <= tMs);
  return { main, hist: before[0] || [...pairs].sort((a, b) => (a.pairCreatedAt || 0) - (b.pairCreatedAt || 0))[0] };
}

/* ước giá lúc gọi từ % thay đổi 5 phút và 1 giờ của DexScreener, chỉ cho call trong 1 giờ qua khi chưa có nến */
function estimate(pair, tMs) {
  const now = +pair.priceUsd, pc = pair.priceChange || {}, age = (Date.now() - tMs) / 6e4;   // phút
  if (!(now > 0) || age > 60) return null;   // xa hơn 1 giờ thì nội suy sai nhiều, để nến lo
  const pts = [[0, now]];
  for (const [k, m] of [['m5', 5], ['h1', 60], ['h6', 360], ['h24', 1440]]) if (pc[k] != null && isFinite(+pc[k]) && +pc[k] > -100) pts.push([m, now / (1 + pc[k] / 100)]);
  if (pair.pairCreatedAt) { const life = (Date.now() - pair.pairCreatedAt) / 6e4; if (age > life) return null; }
  for (let i = 1; i < pts.length; i++) if (age <= pts[i][0]) { const [a0, p0] = pts[i - 1], [a1, p1] = pts[i]; return p0 + (p1 - p0) * (age - a0) / (a1 - a0); }
  return null;
}
/* giá lúc gọi, đỉnh sau khi gọi */
function priceAt(list, tMs) {
  if (!list.length) return null;
  const s = Math.floor(tMs / 1000);
  if (s < list[0][0]) return { p: list[0][1], early: true, peak: Math.max(...list.map(r => r[2])) };
  let i = list.findIndex(r => r[0] + 900 > s); if (i < 0) i = list.length - 1;
  const c = list[i];
  // nến 15 phút: lấy giá mở nếu bài ở nửa đầu nến, giá đóng nếu ở nửa sau
  const p = s - c[0] < 450 ? c[1] : c[4];
  let peak = 0; for (let j = i; j < list.length; j++) peak = Math.max(peak, list[j][2]);
  return { p, early: false, peak };
}

async function build() {
  if (!twKeys().length) return { ok: false, configured: false, error: 'Chưa đặt TWITTERAPI_IO_KEY trên Vercel' };
  const T0 = Date.now(), dbg = (...a) => process.env.XDEBUG && console.log(Date.now() - T0, ...a);
  const R = await roster(); dbg('roster', R.order.length);
  const errs = await refreshTweets(R); dbg('tweets', MEM.tweets.size);
  const rows = [...MEM.tweets.values()].filter(x => x.cas.length && x.cas.length <= 3).sort((a, b) => a.t - b.t);
  const addrs = [...new Set(rows.flatMap(x => x.cas.map(c => c[0])))].slice(-150);
  await resolve(addrs); dbg('ds', addrs.length);
  const tokenOf = a => { const c = MEM.ds.get(a); return c?.pairs ? a : c?.alias && MEM.ds.get(c.alias)?.pairs ? c.alias : null; };

  // một người gọi một token: giữ bài đầu tiên (lúc gọi), đếm số lần nhắc lại
  const calls = new Map();
  for (const x of rows) for (const [a] of x.cas) {
    const ca = tokenOf(a); if (!ca) continue;
    const k = x.handle.toLowerCase() + ':' + ca;
    const c = calls.get(k);
    if (c) { c.mentions++; continue; }
    calls.set(k, { ...x, ca, mentions: 1 });
  }
  // bỏ các tài khoản chỉ dán CA hàng loạt (bot), bỏ token rác không có thanh khoản
  const perHandle = {};
  for (const c of calls.values()) perHandle[c.handle] = (perHandle[c.handle] || 0) + 1;
  let L = [...calls.values()].filter(c => perHandle[c.handle] <= 25);
  L = L.filter(c => { const ps = MEM.ds.get(c.ca).pairs; return ps.some(p => (p.liquidity?.usd || 0) >= 1000 || (p.dexId || '').includes('pump')); });
  L.sort((a, b) => b.t - a.t);
  L = L.slice(0, 160);

  // giá lúc gọi: ưu tiên token có nhiều người gọi, tối đa 22 pool mới mỗi lần
  const pools = new Map();
  for (const c of L) { const { main, hist } = pickPool(MEM.ds.get(c.ca).pairs, c.t); c._main = main; c._hist = hist; pools.set(hist.pairAddress, (pools.get(hist.pairAddress) || 0) + 1); }
  const fresh = [...pools.entries()].filter(([p]) => !MEM.candles.has(p)).sort((a, b) => b[1] - a[1]).map(([p]) => p);
  const stale = [...pools.keys()].filter(p => MEM.candles.has(p) && Date.now() - MEM.candles.get(p).at >= 6e5);
  const budget = T0 + 45000;
  for (const p of [...fresh.slice(0, 14), ...stale.slice(0, 4)]) { if (Date.now() > budget || Date.now() < MEM.gtHold) break; try { await candles(p); dbg('c', p.slice(0, 6), MEM.candles.get(p).list.length); } catch (e) { dbg('cerr', e.message); MEM.candles.set(p, { at: Date.now() - 3e5, list: MEM.candles.get(p)?.list || [] }); } }

  dbg('candles', fresh.length, stale.length);
  const out = L.map(c => {
    const m = c._main, h = c._hist, now = +m.priceUsd || 0, mcNow = m.marketCap || m.fdv || 0;
    const key = c.id + ':' + c.ca, cl = MEM.candles.get(h.pairAddress)?.list || [];
    let at = cl.length ? priceAt(cl, c.t) : null;
    if (at && at.p > 0) MEM.px.set(key, { p: at.p, early: at.early });                       // giá lúc gọi không đổi, giữ lại
    else if (MEM.px.has(key)) at = { ...MEM.px.get(key), peak: 0 };
    let est = false;
    if (!(at && at.p > 0)) { const e = estimate(m, c.t); if (e > 0) { at = { p: e, peak: 0 }; est = true; } }
    if (at) at.peak = Math.max(at.peak || 0, now);
    const ok = at && at.p > 0 && now > 0;
    const hn = c.handle.toLowerCase();
    return {
      id: c.id, url: c.url, handle: c.handle, name: c.name, avatar: c.avatar, followers: c.followers, verified: c.verified, via: c.via,
      wallets: R.m[hn] || [], kol: !!R.m[hn], t: c.t, text: c.text, likes: c.likes, views: c.views, mentions: c.mentions,
      ca: c.ca, sym: m.baseToken?.symbol || '', name_t: m.baseToken?.name || '', logo: m.info?.imageUrl || '', dex: m.dexId, created: m.pairCreatedAt || 0,
      mc_now: mcNow, liq: m.liquidity?.usd || 0, price_now: now, pool: h.pairAddress,
      mc_call: ok ? mcNow * at.p / now : null, x: ok ? now / at.p : null, peak_x: ok && !est && cl.length ? Math.max(1, at.peak / at.p) : null, early: !!(at && at.early), est,
    };
  });

  // bảng xếp hạng người gọi trong 7 ngày (cần ít nhất 2 call có giá)
  const by = {};
  for (const c of out) {
    if (c.x == null) continue;
    const b = by[c.handle] = by[c.handle] || { handle: c.handle, name: c.name, avatar: c.avatar, followers: c.followers, kol: c.kol, wallets: c.wallets, n: 0, xs: [], peaks: [], best: null };
    const pk = c.peak_x ?? Math.max(1, c.x);
    b.n++; b.xs.push(c.x); b.peaks.push(pk);
    if (!b.best || pk > b.best.peak_x) b.best = { sym: c.sym, ca: c.ca, peak_x: pk };
  }
  const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
  const board = Object.values(by).filter(b => b.n >= 2).map(b => {
    const hit2 = b.peaks.filter(p => p >= 2).length / b.n, alive = b.xs.filter(x => x >= 1).length / b.n;
    const avgPeak = b.peaks.reduce((s, v) => s + v, 0) / b.n;
    // điểm: tỷ lệ chạm x2, hệ số đỉnh trung vị, tỷ lệ còn trên giá gọi, có thêm chút cho số lần gọi
    const score = Math.round(Math.min(100, hit2 * 45 + Math.min(med(b.peaks), 10) / 10 * 25 + alive * 20 + Math.min(b.n, 10)));
    return { handle: b.handle, name: b.name, avatar: b.avatar, followers: b.followers, kol: b.kol, wallets: b.wallets, n: b.n, hit2, alive, avg_peak: avgPeak, med_peak: med(b.peaks), med_x: med(b.xs), best: b.best, score };
  }).sort((a, b) => b.score - a.score || b.n - a.n).slice(0, 40);

  return { ok: true, configured: true, updated: Date.now(), tweets: MEM.tweets.size, calls: out, board, kols: R.order.length, errors: errs.slice(0, 3) };
}

let inflight = null;
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  if (q.p === 'ping') { res.setHeader('Cache-Control', 'no-store'); return res.status(200).json({ ok: true, configured: twKeys().length > 0 }); }
  try {
    const d = await (inflight || (inflight = build().finally(() => { inflight = null; })));
    if (!d.ok) { res.setHeader('Cache-Control', 'no-store'); return res.status(d.configured === false ? 200 : 502).json(d); }
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1800');
    return res.status(200).json(d);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ ok: false, error: String(e && e.message || e) });
  }
};
module.exports._test = { extract, priceAt, build, MEM };
