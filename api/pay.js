// /api/pay — thanh toán Premium bằng USDC hoặc SOL trên Solana, tự xác nhận trên chuỗi.
//   GET  /api/pay?info=1      → ví nhận, giá, số SOL tương đương
//   GET  /api/pay?sig=<chữ ký giao dịch> → kiểm tra giao dịch, đúng thì trả token Premium
// Biến môi trường:
//   PAY_WALLET    ví Solana nhận tiền (bắt buộc để bật thanh toán)
//   PAY_USD       giá mỗi tháng, mặc định 88
//   SOL_RPC       RPC Solana, mặc định solana-rpc.publicnode.com
// Không cần cơ sở dữ liệu: token hết hạn đúng 30 ngày kể từ lúc giao dịch lên chuỗi,
// nên dán lại cùng một giao dịch không được thêm ngày. Giao dịch cũ hơn 3 ngày không nhận.
const P = require('./_premium');
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const RPC = process.env.SOL_RPC || 'https://solana-rpc.publicnode.com';
const PRICE = () => +process.env.PAY_USD || 88;
const DAYS = 30, MAX_AGE = 3 * 864e5, SOL_SLIP = 0.03;

async function solPrice() {
  const r = await fetch('https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112');
  const j = await r.json();
  const ps = (j.pairs || []).filter(p => p.quoteToken?.symbol === 'USDC' || p.quoteToken?.symbol === 'USDT').sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
  const v = +ps[0]?.priceUsd; if (!(v > 0)) throw new Error('NO_SOL_PRICE');
  return v;
}
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message || 'RPC'); return j.result;
}

/* số USDC và SOL mà ví nhận được trong giao dịch */
function received(tx, wallet) {
  const m = tx.meta, keys = tx.transaction.message.accountKeys.map(k => k.pubkey || k);
  const i = keys.indexOf(wallet);
  const sol = i >= 0 ? (m.postBalances[i] - m.preBalances[i]) / 1e9 : 0;
  const bal = (arr, idx) => { const b = (arr || []).find(x => x.accountIndex === idx); return b ? +b.uiTokenAmount.uiAmountString : 0; };
  let usdc = 0;
  const idxs = new Set([...(m.preTokenBalances || []), ...(m.postTokenBalances || [])].filter(b => b.mint === USDC && b.owner === wallet).map(b => b.accountIndex));
  for (const idx of idxs) usdc += bal(m.postTokenBalances, idx) - bal(m.preTokenBalances, idx);
  return { sol, usdc };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const wallet = String(process.env.PAY_WALLET || '').trim();
  const q = req.query || {};
  if (!wallet || !P.enabled()) return res.status(200).json({ ok: false, enabled: false, error: 'Chưa bật thanh toán' });
  if (q.info) {
    let sol = null; try { sol = +(PRICE() / await solPrice()).toFixed(3); } catch (e) {}
    return res.status(200).json({ ok: true, enabled: true, wallet, usd: PRICE(), sol, days: DAYS });
  }
  const sig = String(q.sig || '').trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig)) return res.status(200).json({ ok: false, error: 'Mã giao dịch không hợp lệ' });
  try {
    const tx = await rpc('getTransaction', [sig, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]);
    if (!tx) return res.status(200).json({ ok: false, error: 'Chưa thấy giao dịch trên chuỗi, đợi vài giây rồi thử lại' });
    if (tx.meta?.err) return res.status(200).json({ ok: false, error: 'Giao dịch bị lỗi trên chuỗi' });
    const at = (tx.blockTime || 0) * 1000;
    if (!at || Date.now() - at > MAX_AGE) return res.status(200).json({ ok: false, error: 'Giao dịch quá cũ (hơn 3 ngày)' });
    const got = received(tx, wallet);
    let paidUsd = got.usdc, via = 'USDC';
    if (got.usdc < PRICE() * 0.999 && got.sol > 0) { const px = await solPrice(); paidUsd = got.sol * px * (1 + SOL_SLIP); via = 'SOL'; }
    if (paidUsd < PRICE() * 0.999) return res.status(200).json({ ok: false, error: `Giao dịch chỉ chuyển khoảng $${paidUsd.toFixed(2)} vào ví nhận, cần $${PRICE()}` });
    const months = Math.max(1, Math.floor(paidUsd / PRICE() + 1e-6));
    const exp = at + months * DAYS * 864e5;
    return res.status(200).json({ ok: true, kind: 'pro', via, token: P.issueUntil('pro', exp, sig.slice(0, 10)), exp });
  } catch (e) {
    return res.status(200).json({ ok: false, error: 'Không kiểm tra được giao dịch lúc này, thử lại sau' });
  }
};
