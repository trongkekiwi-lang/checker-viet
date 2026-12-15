// /api/premium
//   ?status=1            → web đang thu phí hay chưa
//   ?trial=1             → token dùng thử 24 giờ
//   ?code=MA             → đổi mã Premium lấy token (số ngày theo PREMIUM_CODES)
//   ?check=<token>       → kiểm tra token còn hạn không
const P = require('./_premium');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  if (!P.enabled()) return res.status(200).json({ ok: true, open: true });
  if (q.status) return res.status(200).json({ ok: true, open: false });
  if (q.check) { const p = P.verify(q.check); return res.status(200).json({ ok: !!p, kind: p?.k, exp: p?.exp }); }
  if (q.trial) return res.status(200).json({ ok: true, kind: 'trial', token: P.issue('trial', 1), exp: Date.now() + 864e5 });
  if (q.code) {
    const days = P.codeDays(q.code);
    if (!days) return res.status(200).json({ ok: false, error: 'Mã không đúng hoặc đã hết hạn' });
    return res.status(200).json({ ok: true, kind: 'pro', token: P.issue('pro', days), exp: Date.now() + days * 864e5 });
  }
  return res.status(400).json({ ok: false });
};
