/* soi. plan — gói Thường (miễn phí) và Premium $88/tháng.
 * Thường: thẻ kết luận, check an toàn, bảng hot, top 5 KOL, 10 lượt soi mỗi ngày, watchlist 5 token.
 * Premium: narrative X đầy đủ, lịch sử dev đầy đủ, ví phụ KOL và nhóm ví, lãi lỗ KOL, full top KOL, smart money, cảnh báo Telegram, không giới hạn.
 * Phần tốn tiền (narrative X) được khoá ở server bằng token ký; các phần khác khoá ở giao diện. */
const PRICE = '$88';
const FREE_SCANS = 10, FREE_WL = 5, FREE_TOP = 5, FREE_SM = 3;
const PLAN = {
  st: ld('soi.plan', { token: '', kind: '', exp: 0, trialUsed: false }),
  open: null,                                   // null = chưa biết; true = server chưa bật thu phí (mọi thứ mở)
  isPro() { return this.open === true || (this.st.token && this.st.exp > Date.now()); },
  kind() { return this.open === true ? 'open' : this.isPro() ? this.st.kind : 'free'; },
  save() { sv('soi.plan', this.st); renderPlanBadge(); },
  // đếm số CA khác nhau đã soi hôm nay (soi lại cùng một CA không mất lượt)
  today() { const d = ld('soi.scans', {}); return d.day === new Date().toDateString() && Array.isArray(d.cas) ? d.cas : []; },
  scansToday() { return this.today().length; },
  useScan(ca) { const cas = this.today(); if (!cas.includes(ca)) cas.push(ca); sv('soi.scans', { day: new Date().toDateString(), cas }); },
};

async function planInit() {
  if (!/^https?:$/.test(location.protocol)) { PLAN.open = true; return; }
  try {
    const r = await J('/api/premium?status=1', {}, 8000);
    PLAN.open = !!r.open;
    if (!PLAN.open && PLAN.st.token) { const c = await J('/api/premium?check=' + encodeURIComponent(PLAN.st.token), {}, 8000); if (!c.ok) { PLAN.st.token = ''; PLAN.st.exp = 0; PLAN.save(); } }
  } catch (e) { PLAN.open = false; }        // không có server (ví dụ mở file) → coi như gói thường
  renderPlanBadge();
  if (RS.cur) renderReport(RS.cur);
  if (typeof RW !== 'undefined' && RW.cur) renderWallet(RW.cur);
  if (typeof renderTop === 'function') renderTop();
  if (typeof renderSmart === 'function' && TOP.sm.length) renderSmart();
}

/* chặn trước khi soi: hết 10 lượt/ngày thì mời nâng cấp */
function planGateScan(ca) {
  if (PLAN.isPro() || PLAN.open === null) return true;
  if (PLAN.today().includes(ca)) return true;
  const n = PLAN.scansToday();
  if (n >= FREE_SCANS) { openUpgrade(`Bạn đã dùng hết ${FREE_SCANS} lượt soi miễn phí hôm nay.`); return false; }
  PLAN.useScan(ca); renderPlanBadge(); return true;
}

/* khung khoá: hiện nội dung bị làm mờ + lời mời */
function lockBox(inner, title, hint) {
  if (PLAN.isPro()) return inner;
  return `<div class="lock"><div class="lockc" aria-hidden="true" inert>${inner}</div><div class="lockv"><b>🔒 ${esc(title)}</b>${hint ? `<small>${hint}</small>` : ''}<button type="button" class="btn big" data-upgrade>Mở bằng Premium</button></div></div>`;
}
const proTag = () => PLAN.isPro() ? '' : '<span class="pro">PRO</span>';

function renderPlanBadge() {
  const b = $('#planBtn'); if (!b) return;
  const k = PLAN.kind();
  if (k === 'open') { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = k === 'pro' ? `★ Premium <small>${Math.max(1, Math.ceil((PLAN.st.exp - Date.now()) / 864e5))} ngày</small>` : k === 'trial' ? `★ Dùng thử <small>${Math.max(1, Math.ceil((PLAN.st.exp - Date.now()) / 36e5))} giờ</small>` : `Premium <small>${Math.max(0, FREE_SCANS - PLAN.scansToday())}/${FREE_SCANS} lượt</small>`;
  b.classList.toggle('on', k === 'pro' || k === 'trial');
}

let PAY = null;
async function loadPay() {
  try { PAY = await J('/api/pay?info=1', {}, 8000); } catch (e) { PAY = { ok: false }; }
  const on = !!PAY?.ok;
  $('#upPay').hidden = !on;
  if (on) { $('#payWallet').textContent = PAY.wallet; $('#payWallet').dataset.copy = PAY.wallet; $('#payUsd').textContent = '$' + PAY.usd; $('#paySol').textContent = PAY.sol ? '≈' + PAY.sol : 'số SOL tương đương'; }
}
async function paySubmit() {
  const sig = $('#paySig').value.trim(); if (!sig) return;
  $('#upMsg').textContent = 'Đang kiểm tra giao dịch trên chuỗi…';
  try {
    const r = await J('/api/pay?sig=' + encodeURIComponent(sig), {}, 25000);
    if (!r.ok) return $('#upMsg').textContent = r.error || 'Không xác nhận được';
    Object.assign(PLAN.st, { token: r.token, kind: 'pro', exp: r.exp }); PLAN.save();
    $('#dlgUp').close(); toast(`Đã mở Premium tới ${new Date(r.exp).toLocaleDateString('vi-VN')}`); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Không kết nối được, thử lại sau'; }
}
function openUpgrade(reason) {
  if (!PAY && /^https?:$/.test(location.protocol)) loadPay();
  $('#upReason').textContent = reason || '';
  $('#upReason').hidden = !reason;
  $('#upTrial').hidden = PLAN.st.trialUsed || PLAN.isPro();
  $('#upMsg').textContent = '';
  $('#dlgUp').showModal();
}
async function redeem(code) {
  try {
    const r = await J('/api/premium?code=' + encodeURIComponent(code.trim()), {}, 10000);
    if (!r.ok) return $('#upMsg').textContent = r.error || 'Mã không đúng';
    if (r.open) { PLAN.open = true; return $('#dlgUp').close(); }
    Object.assign(PLAN.st, { token: r.token, kind: r.kind, exp: r.exp }); PLAN.save();
    $('#dlgUp').close(); toast('Đã mở Premium'); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Không kết nối được, thử lại sau'; }
}
async function startTrial() {
  try {
    const r = await J('/api/premium?trial=1', {}, 10000);
    if (r.open) { PLAN.open = true; $('#dlgUp').close(); return afterPlanChange(); }
    Object.assign(PLAN.st, { token: r.token, kind: 'trial', exp: r.exp, trialUsed: true }); PLAN.save();
    $('#dlgUp').close(); toast('Đã mở Premium dùng thử 24 giờ'); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Không kết nối được, thử lại sau'; }
}
function afterPlanChange() {
  if (typeof RW !== 'undefined' && RW.cur) renderWallet(RW.cur);
  if (RS.cur) { RS.cur.xn = undefined; loadNarrative(RS.cur, () => { if (RS.cur) renderReport(RS.cur); }); renderReport(RS.cur); }
  if (typeof renderTop === 'function') renderTop();
  if (typeof renderSmart === 'function') renderSmart();
  if (typeof renderCallout === 'function' && CO.list.length) renderCallout();
  renderWL();
}

document.addEventListener('click', e => { if (e.target.closest('[data-upgrade]')) { e.preventDefault(); openUpgrade(); } });
$('#planBtn').onclick = () => openUpgrade();
$('#upTrial').onclick = startTrial;
$('#payCheck').onclick = paySubmit;
$('#upForm').addEventListener('submit', e => { if (e.submitter?.value !== 'redeem') return; e.preventDefault(); if ($('#upCode').value.trim()) redeem($('#upCode').value); });
renderPlanBadge();
planInit();
