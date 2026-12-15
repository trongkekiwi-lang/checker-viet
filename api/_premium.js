// Mã Premium: token ký HMAC, không cần cơ sở dữ liệu.
// PREMIUM_SECRET: chuỗi bí mật bất kỳ (dài, ngẫu nhiên). Chưa đặt = mọi tính năng đều mở (chế độ chưa thu phí).
// PREMIUM_CODES: danh sách mã bán cho khách, dạng "MA1:30,MA2:30" (mã:số ngày).
const crypto = require('crypto');

const enabled = () => !!process.env.PREMIUM_SECRET;
const b64 = s => Buffer.from(s).toString('base64url');
const sign = body => crypto.createHmac('sha256', process.env.PREMIUM_SECRET).update(body).digest('base64url');

function issue(kind, days, id) {
  const body = b64(JSON.stringify({ k: kind, exp: Date.now() + days * 864e5, id: id || crypto.randomUUID().slice(0, 8) }));
  return `${body}.${sign(body)}`;
}
// token hết hạn đúng thời điểm exp (ms) cho trước: dùng cho thanh toán, dán lại cùng giao dịch không cộng thêm ngày
function issueUntil(kind, exp, id) {
  const body = b64(JSON.stringify({ k: kind, exp, id: id || crypto.randomUUID().slice(0, 8) }));
  return `${body}.${sign(body)}`;
}
function verify(token) {
  if (!enabled()) return { k: 'open', exp: Infinity };
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const good = sign(body);
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch (e) { return null; }
}
function codeDays(code) {
  const list = String(process.env.PREMIUM_CODES || '').split(/[\s,]+/).filter(Boolean);
  for (const x of list) { const [c, d] = x.split(':'); if (c && c === String(code || '').trim()) return +d || 30; }
  return 0;
}
module.exports = { enabled, issue, issueUntil, verify, codeDays };
