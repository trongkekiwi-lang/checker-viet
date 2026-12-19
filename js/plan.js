/* Degen Eye plan — Free and Premium $88/month.
 * Free: verdict card, safety checks, hot board, top 5 KOLs, 10 scans a day, 5-token watchlist.
 * Premium: full X narrative, full dev history, KOL side wallets and clusters, KOL PnL, full top KOLs, smart money, Telegram alerts, unlimited.
 * The paid-API part (X narrative) is locked server-side with a signed token; the rest is locked in the UI. */
const PRICE = '$88';
const FREE_SCANS = 10, FREE_WL = 5, FREE_TOP = 5, FREE_SM = 3;
const PLAN = {
  st: ld('soi.plan', { token: '', kind: '', exp: 0, trialUsed: false }),
  open: null,                                   // null = unknown; true = server has no paywall set (everything open)
  isPro() { return this.open === true || (this.st.token && this.st.exp > Date.now()); },
  kind() { return this.open === true ? 'open' : this.isPro() ? this.st.kind : 'free'; },
  save() { sv('soi.plan', this.st); renderPlanBadge(); },
  // count distinct CAs scanned today (rescanning the same CA is free)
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
  } catch (e) { PLAN.open = false; }        // no server (e.g. opened as a file) → treat as free
  renderPlanBadge();
  if (typeof RS !== 'undefined' && RS.cur) renderReport(RS.cur);
  if (typeof RW !== 'undefined' && RW.cur) renderWallet(RW.cur);
  if (typeof renderTop === 'function') renderTop();
  if (typeof renderSmart === 'function' && TOP.sm.length) renderSmart();
}

/* gate before scanning: out of 10 daily scans → upsell */
function planGateScan(ca) {
  if (PLAN.isPro() || PLAN.open === null) return true;
  if (PLAN.today().includes(ca)) return true;
  const n = PLAN.scansToday();
  if (n >= FREE_SCANS) { openUpgrade(`You burned all ${FREE_SCANS} free scans today, anon.`); return false; }
  PLAN.useScan(ca); renderPlanBadge(); return true;
}

/* lock box: blurred content + upsell */
function lockBox(inner, title, hint) {
  if (PLAN.isPro()) return inner;
  return `<div class="lock"><div class="lockc" aria-hidden="true" inert>${inner}</div><div class="lockv"><b>🔒 ${esc(title)}</b>${hint ? `<small>${hint}</small>` : ''}<button type="button" class="btn big" data-upgrade>Unlock with Premium</button></div></div>`;
}
const proTag = () => PLAN.isPro() ? '' : '<span class="pro">PRO</span>';

function renderPlanBadge() {
  const b = $('#planBtn'); if (!b) return;
  const k = PLAN.kind();
  if (k === 'open') { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = k === 'pro' ? `★ Premium <small>${Math.max(1, Math.ceil((PLAN.st.exp - Date.now()) / 864e5))}d left</small>` : k === 'trial' ? `★ Trial <small>${Math.max(1, Math.ceil((PLAN.st.exp - Date.now()) / 36e5))}h left</small>` : `Premium <small>${Math.max(0, FREE_SCANS - PLAN.scansToday())}/${FREE_SCANS} scans</small>`;
  b.classList.toggle('on', k === 'pro' || k === 'trial');
}

let PAY = null;
async function loadPay() {
  try { PAY = await J('/api/pay?info=1', {}, 8000); } catch (e) { PAY = { ok: false }; }
  const on = !!PAY?.ok;
  $('#upPay').hidden = !on;
  if (on) { $('#payWallet').textContent = PAY.wallet; $('#payWallet').dataset.copy = PAY.wallet; $('#payUsd').textContent = '$' + PAY.usd; $('#paySol').textContent = PAY.sol ? '≈' + PAY.sol : 'the same in SOL'; }
}
async function paySubmit() {
  const sig = $('#paySig').value.trim(); if (!sig) return;
  $('#upMsg').textContent = 'Checking the tx onchain…';
  try {
    const r = await J('/api/pay?sig=' + encodeURIComponent(sig), {}, 25000);
    if (!r.ok) return $('#upMsg').textContent = r.error || 'Could not verify that tx';
    Object.assign(PLAN.st, { token: r.token, kind: 'pro', exp: r.exp }); PLAN.save();
    $('#dlgUp').close(); toast(`Premium unlocked until ${new Date(r.exp).toLocaleDateString('en-US')} 🚀`); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Connection failed, try again in a sec'; }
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
    if (!r.ok) return $('#upMsg').textContent = r.error || 'Wrong code';
    if (r.open) { PLAN.open = true; return $('#dlgUp').close(); }
    Object.assign(PLAN.st, { token: r.token, kind: r.kind, exp: r.exp }); PLAN.save();
    $('#dlgUp').close(); toast('Premium unlocked 🚀'); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Connection failed, try again in a sec'; }
}
async function startTrial() {
  try {
    const r = await J('/api/premium?trial=1', {}, 10000);
    if (r.open) { PLAN.open = true; $('#dlgUp').close(); return afterPlanChange(); }
    Object.assign(PLAN.st, { token: r.token, kind: 'trial', exp: r.exp, trialUsed: true }); PLAN.save();
    $('#dlgUp').close(); toast('24h Premium trial unlocked 🚀'); afterPlanChange();
  } catch (e) { $('#upMsg').textContent = 'Connection failed, try again in a sec'; }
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
