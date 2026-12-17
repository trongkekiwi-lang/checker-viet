// Latest X narrative for a token.
// Source 1: xAI Grok (Responses API + x_search tool) reads X and summarizes. Env: XAI_API_KEY (optional XAI_MODEL).
// Source 2 (backup): twitterapi.io advanced search, latest posts analyzed in-house. Env: TWITTERAPI_IO_KEY (comma-separated keys).
// Keys stay on the server. Results are cached on Vercel's CDN for 10 min to save money.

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
  const prompt = `You are a memecoin analyst. Search X for posts from the last 3 days about the token $${sym}${name ? ` (${name})` : ''}, contract address ${ca}.
Only use posts really about this exact token (the CA or the $${sym} ticker in a crypto/memecoin context). Skip spam, "just launched" bots and copy-paste shills.
Reply with ONE JSON object only, written in English with a casual crypto-degen tone, in exactly this shape:
{"summary":"2-4 sentences: what story is this token running on, why people are buying, what is new in the last 24h",
 "narrative":["2-5 short tags, e.g. AI agent, dog meme, celeb, politics"],
 "sentiment":"bullish | neutral | bearish | chaotic",
 "buzz":"dead | low | medium | high | very high",
 "kols":[{"handle":"X handle without @","followers":"follower count if known","gist":"what they said, 1 sentence"}],
 "red_flags":["bad signs if any: project account renamed, dev accused, mostly bots, etc."],
 "posts":[{"handle":"account","text":"1 sentence summary of the post","url":"link to the post on x.com"}]}
Max 5 kols and 6 posts, prefer fresh posts with the most engagement. If almost nobody talks about the token, say so in the summary and set buzz to "dead".`;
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
  if (!data) throw new Error('xAI returned a bad format');
  return { source: 'grok', ...data, sources, usage: j.usage?.server_side_tool_usage_details || null };
}

const { viaTwitterApi } = require('./_twitter');

const P = require('./_premium');
const MEM = new Map();   // in-memory instance cache: teaser and full version share one X call

/* teaser for free users: enough to see something is up, not enough to use */
function teaser(o) {
  const first = String(o.summary || '').split(/(?<=[.!?])\s/)[0] || '';
  return {
    ok: true, at: o.at, source: o.source, locked: true,
    summary: first, buzz: o.buzz, sentiment: o.sentiment, red_flags: (o.red_flags || []).slice(0, 1),
    narrative: (o.narrative || []).slice(0, 1), more: { narrative: Math.max(0, (o.narrative || []).length - 1), kols: (o.kols || []).length, posts: (o.posts || []).length, red_flags: Math.max(0, (o.red_flags || []).length - 1) },
    stats: o.stats ? { perH: o.stats.perH, posts24h: o.stats.posts24h } : undefined,
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  const ca = String(q.ca || '').trim();
  if (!/^([1-9A-HJ-NP-Za-km-z]{32,44}|0x[0-9a-fA-F]{40})$/.test(ca)) return res.status(400).json({ error: 'BAD_CA' });
  const args = { ca, sym: clean(q.sym).replace(/^\$/, ''), name: clean(q.name) };
  const full = !!P.verify(q.t);
  const send = o => {
    res.setHeader('Cache-Control', full && P.enabled() ? 'private, max-age=300' : `public, s-maxage=${TTL}, stale-while-revalidate=${TTL}`);
    return res.status(200).json(full ? o : teaser(o));
  };
  const hit = MEM.get(ca);
  if (hit && Date.now() - hit.at < TTL * 1000) return send(hit);
  const errors = [];
  for (const fn of [viaGrok, viaTwitterApi]) {
    try {
      const out = await fn(args);
      if (out) {
        const o = { ok: true, at: Date.now(), ...out, errors };
        MEM.set(ca, o); if (MEM.size > 300) MEM.delete(MEM.keys().next().value);
        return send(o);
      }
    } catch (e) { errors.push(String(e && e.message || e)); }
  }
  res.setHeader('Cache-Control', 'no-store');
  const configured = !!(process.env.XAI_API_KEY || process.env.TWITTERAPI_IO_KEY);
  return res.status(configured ? 502 : 200).json({ ok: false, configured, errors });
};
