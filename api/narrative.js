// Narrative mới nhất trên X cho một token.
// Nguồn 1: xAI Grok (Responses API + công cụ x_search) — đọc bài trên X và tóm tắt. Biến môi trường: XAI_API_KEY (tuỳ chọn XAI_MODEL).
// Nguồn 2 (dự phòng): twitterapi.io advanced search — lấy bài mới nhất, tự thống kê. Biến môi trường: TWITTERAPI_IO_KEY.
// Key chỉ nằm trên server. Kết quả được cache trên CDN của Vercel 10 phút để đỡ tốn tiền.

const TTL = 600;
const clean = s => String(s || '').replace(/[^\p{L}\p{N} $._-]/gu, '').slice(0, 40);

async function withTimeout(p, ms) {
  let t; const to = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); });
  try { return await Promise.race([p, to]); } finally { clearTimeout(t); }
}

function extractJson(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

async function viaGrok({ ca, sym, name }) {
  const key = process.env.XAI_API_KEY;
  if (!key) return null;
  const from = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const prompt = `Bạn là nhà phân tích memecoin. Tìm trên X các bài đăng trong 3 ngày gần đây về token $${sym}${name ? ` (${name})` : ''}, contract address ${ca}.
Chỉ dùng bài thật sự nói về đúng token này (có CA hoặc ticker $${sym} trong ngữ cảnh crypto/memecoin). Bỏ qua bài spam, bot "just launched", shill lặp lại.
Trả lời DUY NHẤT một object JSON, viết bằng tiếng Việt, theo đúng cấu trúc:
{"summary":"2-4 câu: token này đang được kể câu chuyện gì, vì sao người ta mua, điều gì mới nhất trong 24 giờ",
 "narrative":["2-5 nhãn ngắn, ví dụ AI agent, meme chó, celeb, chính trị"],
 "sentiment":"tích cực | trung lập | tiêu cực | hỗn loạn",
 "buzz":"không có | thấp | vừa | cao | rất cao",
 "kols":[{"handle":"tài khoản X không có @","followers":"số người theo dõi nếu biết","gist":"họ nói gì, 1 câu"}],
 "red_flags":["dấu hiệu xấu nếu có: tài khoản dự án đổi tên, dev bị tố, chủ yếu bot, v.v."],
 "posts":[{"handle":"tài khoản","text":"tóm tắt bài 1 câu","url":"link bài trên x.com"}]}
Tối đa 5 kols và 6 posts, ưu tiên bài mới và nhiều tương tác. Nếu gần như không ai nói về token, ghi rõ trong summary và để buzz là "không có".`;
  const r = await withTimeout(fetch('https://api.x.ai/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.XAI_MODEL || 'grok-4.7',
      input: prompt,
      tools: [{ type: 'x_search', from_date: from }],
      max_turns: 3,
    }),
  }), 50000);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('xAI ' + r.status + ' ' + (j.error?.message || j.error || j.message || '').toString().slice(0, 120));
  const blocks = (j.output || []).filter(o => o.type === 'message').flatMap(o => o.content || []).filter(c => c.type === 'output_text');
  const text = blocks.map(b => b.text).join('\n') || j.output_text || '';
  const sources = [...new Set(blocks.flatMap(b => (b.annotations || []).filter(a => a.url).map(a => a.url)))].slice(0, 12);
  const data = extractJson(text);
  if (!data) throw new Error('xAI trả về không đúng định dạng');
  return { source: 'grok', ...data, sources, usage: j.usage?.server_side_tool_usage_details || null };
}

async function viaTwitterApi({ ca, sym }) {
  const key = process.env.TWITTERAPI_IO_KEY;
  if (!key) return null;
  const q = `(${ca}${sym && sym.length >= 2 ? ` OR $${sym}` : ''}) -filter:retweets`;
  const u = new URL('https://api.twitterapi.io/twitter/tweet/advanced_search');
  u.searchParams.set('query', q);
  u.searchParams.set('queryType', 'Latest');
  const tweets = [];
  let cursor = '';
  for (let page = 0; page < 3; page++) {               // tối đa ~60 bài, khoảng $0.01 mỗi lần soi
    if (cursor) u.searchParams.set('cursor', cursor);
    const r = await withTimeout(fetch(u, { headers: { 'X-API-Key': key } }), 15000);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('twitterapi.io ' + r.status + ' ' + (j.msg || j.message || '').toString().slice(0, 120));
    tweets.push(...(j.tweets || []));
    if (!j.has_next_page || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  const now = Date.now();
  const rows = tweets.map(t => ({
    handle: t.author?.userName || '', followers: +t.author?.followers || 0, blue: !!t.author?.isBlueVerified,
    text: String(t.text || '').slice(0, 280), url: t.url || (t.author?.userName && t.id ? `https://x.com/${t.author.userName}/status/${t.id}` : ''),
    t: Date.parse(t.createdAt) || 0, likes: +t.likeCount || 0, rts: +t.retweetCount || 0, views: +t.viewCount || 0,
  }));
  const d24 = rows.filter(x => now - x.t < 864e5);
  const authors = new Set(rows.map(x => x.handle));
  const big = [...new Map(rows.filter(x => x.followers >= 5000).sort((a, b) => b.followers - a.followers).map(x => [x.handle, x])).values()].slice(0, 6);
  const top = rows.slice().sort((a, b) => (b.likes * 3 + b.rts * 5 + b.views / 100) - (a.likes * 3 + a.rts * 5 + a.views / 100)).slice(0, 6);
  return {
    source: 'twitterapi',
    stats: { posts: rows.length, posts24h: d24.length, authors: authors.size, views: rows.reduce((s, x) => s + x.views, 0), likes: rows.reduce((s, x) => s + x.likes, 0), newest: rows[0]?.t || 0 },
    kols: big.map(x => ({ handle: x.handle, followers: x.followers, gist: x.text.slice(0, 140) })),
    posts: top,
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  const ca = String(q.ca || '').trim();
  if (!/^([1-9A-HJ-NP-Za-km-z]{32,44}|0x[0-9a-fA-F]{40})$/.test(ca)) return res.status(400).json({ error: 'BAD_CA' });
  const args = { ca, sym: clean(q.sym).replace(/^\$/, ''), name: clean(q.name) };
  const errors = [];
  for (const fn of [viaGrok, viaTwitterApi]) {
    try {
      const out = await fn(args);
      if (out) {
        res.setHeader('Cache-Control', `public, s-maxage=${TTL}, stale-while-revalidate=${TTL}`);
        return res.status(200).json({ ok: true, at: Date.now(), ...out, errors });
      }
    } catch (e) { errors.push(String(e && e.message || e)); }
  }
  res.setHeader('Cache-Control', 'no-store');
  const configured = !!(process.env.XAI_API_KEY || process.env.TWITTERAPI_IO_KEY);
  return res.status(configured ? 502 : 200).json({ ok: false, configured, errors });
};
