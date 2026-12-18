/* Degen Eye share — draws a 1200×675 report card for X / Telegram */
const SHARE_COL = { red: '#ff4d3d', yellow: '#ffd60a', green: '#12b76a' };

function wrapText(ctx, text, maxW) {
  const words = String(text).split(' '), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur); return lines;
}
function loadImg(src) {
  return new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; setTimeout(() => res(null), 3000); });
}
async function drawShare(R) {
  await document.fonts?.ready;
  const V = R.V || SoiVerdict.verdict(R), m = tokenMeta(R), P = R.P || {}, gi = R.gi || {};
  const W = 1200, H = 675, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), col = SHARE_COL[V.level], D = 'Unbounded, sans-serif', B = '"Be Vietnam Pro", sans-serif';
  x.fillStyle = '#0a0c1b'; x.fillRect(0, 0, W, H);
  // decorative bubbles
  let seed = R.ca.length * 97; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 26; i++) { x.beginPath(); x.arc(760 + rnd() * 460, rnd() * H, 8 + rnd() ** 2 * 70, 0, 7); x.fillStyle = ['#ff3d8b', '#ffd60a', '#3b4dff', '#151b6e', col][i % 5]; x.globalAlpha = .18; x.fill(); }
  x.globalAlpha = 1;
  x.fillStyle = col; x.fillRect(0, 0, 18, H);
  // token
  const img = await loadImg(m.img);
  x.save(); x.beginPath(); x.roundRect ? x.roundRect(64, 56, 96, 96, 24) : x.rect(64, 56, 96, 96); x.clip();
  if (img) x.drawImage(img, 64, 56, 96, 96); else { x.fillStyle = '#ff3d8b'; x.fillRect(64, 56, 96, 96); x.fillStyle = '#fff'; x.font = `900 38px ${D}`; x.textAlign = 'center'; x.fillText(m.sym.slice(0, 2).toUpperCase(), 112, 118); x.textAlign = 'left'; }
  x.restore();
  x.fillStyle = '#f1f0ff'; x.font = `800 56px ${D}`; x.fillText('$' + m.sym.slice(0, 14), 184, 112);
  x.fillStyle = '#9a9cc2'; x.font = `500 24px ${B}`; x.fillText(`${CH[R.chain]} · ${short(R.ca)}`, 186, 148);
  // score ring
  const cx = 1040, cy = 150, r = 84;
  x.lineWidth = 18; x.strokeStyle = 'rgba(255,255,255,.12)'; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.stroke();
  x.strokeStyle = col; x.lineCap = 'round'; x.beginPath(); x.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * V.score / 100); x.stroke();
  x.fillStyle = '#f1f0ff'; x.textAlign = 'center'; x.font = `900 60px ${D}`; x.fillText(V.score, cx, cy + 20);
  x.font = `600 18px ${B}`; x.fillStyle = '#9a9cc2'; x.fillText('/100', cx, cy + 48); x.textAlign = 'left';
  // verdict
  x.fillStyle = col; x.font = `900 44px ${D}`; x.fillText(V.title.toUpperCase(), 64, 240);
  x.fillStyle = '#f1f0ff'; x.font = `500 26px ${B}`;
  let y = 300;
  V.reasons.slice(0, 3).forEach(rs => {
    x.fillStyle = rs.good ? '#12b76a' : rs.sev >= 50 ? '#ff4d3d' : '#ffd60a'; x.beginPath(); x.arc(76, y - 9, 9, 0, 7); x.fill();
    x.fillStyle = '#f1f0ff';
    wrapText(x, rs.t, 820).slice(0, 2).forEach(l => { x.fillText(l, 100, y); y += 34; }); y += 14;
  });
  // stats
  const mc = P.marketCap || P.fdv, liq = P.liquidity?.usd ?? +gi.liquidity, stats = [['MCap', usd(mc)], ['Liquidity', usd(liq)], ['Holder', contractFacts(R).holders ? Math.round(contractFacts(R).holders).toLocaleString('en') : '–'], ['24h', isFinite(+P.priceChange?.h24) ? (P.priceChange.h24 >= 0 ? '+' : '') + (+P.priceChange.h24).toFixed(0) + '%' : '–']];
  stats.forEach((s, i) => {
    const sx = 64 + i * 240; x.fillStyle = '#12152b'; x.fillRect(sx, 540, 224, 84); x.strokeStyle = '#262a4d'; x.lineWidth = 2; x.strokeRect(sx, 540, 224, 84);
    x.fillStyle = '#9a9cc2'; x.font = `500 18px ${B}`; x.fillText(s[0], sx + 18, 572); x.fillStyle = '#f1f0ff'; x.font = `800 28px ${B}`; x.fillText(s[1], sx + 18, 608);
  });
  x.fillStyle = '#ff3d8b'; x.font = `900 40px ${D}`; x.textAlign = 'right'; x.fillText('degen eye.', W - 56, 612);
  x.fillStyle = '#9a9cc2'; x.font = `500 16px ${B}`; x.fillText('DYOR · NFA · don\'t be exit liquidity', W - 56, 640); x.textAlign = 'left';
  return c;
}
async function openShare(R) {
  const dlg = $('#dlgShare'), box = $('#shareImg');
  box.innerHTML = '<p class="load">Cooking the card</p>'; dlg.showModal();
  let c;
  try { c = await drawShare(R); } catch (e) { box.innerHTML = '<div class="empty">Couldn\'t draw the card: ' + esc(e.message) + '</div>'; return; }
  let url; try { url = c.toDataURL('image/png'); } catch (e) { box.innerHTML = '<div class="empty">Your browser blocked the logo image, try again later.</div>'; return; }
  box.innerHTML = `<img src="${url}" alt="Report card ${esc(tokenMeta(R).sym)}">`;
  const V = R.V, sym = tokenMeta(R).sym;
  const txt = `$${sym} x-rayed at ${V.score}/100 (${V.title})\n${V.reasons.slice(0, 3).map(r => (r.good ? '✅ ' : '⚠️ ') + r.t).join('\n')}\n\n${location.href.split('#')[0]}#${R.ca}`;
  $('#shareDl').onclick = () => { const a = document.createElement('a'); a.href = url; a.download = `degen-eye-${sym}.png`; a.click(); };
  $('#shareCopy').onclick = async () => {
    try { const blob = await new Promise(r => c.toBlob(r, 'image/png')); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Image copied'); }
    catch (e) { toast('Browser won\'t copy images, download it instead'); }
  };
  $('#shareX').href = 'https://x.com/intent/post?text=' + encodeURIComponent(txt);
  $('#shareTxt').onclick = () => copy(txt);
}
