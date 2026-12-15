/* soi. verdict — gộp mọi tín hiệu thành một kết luận xanh / vàng / đỏ kèm lý do.
 * Hàm thuần: chỉ đọc dữ liệu đã tải trong R, không gọi mạng.
 * Mỗi tín hiệu: {t: câu tiếng Việt, sev: mức nặng 0–100 (càng cao càng xấu), good: true nếu là điểm cộng, area} */
(function (root) {
  'use strict';
  const n = v => (v === null || v === undefined || v === '') ? NaN : +v;
  const p = x => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';

  function signals(R) {
    const out = [], bad = (area, t, sev) => out.push({ area, t, sev }), good = (area, t, w = 1) => out.push({ area, t, sev: 0, good: true, w });
    const gi = R.gi || {}, st = gi.stat || {}, dv = gi.dev || {}, sec = R.sec || {}, gp = R.gp || {}, P = R.P || {};
    const sol = R.chain === 'solana';

    /* 1. hợp đồng */
    if (sol) {
      const mint = sec.renounced_mint ?? (R.rpc ? !R.rpc.mintAuth : undefined) ?? (gp.mintable ? +gp.mintable.status !== 1 : undefined);
      const frz = sec.renounced_freeze_account ?? (R.rpc ? !R.rpc.freezeAuth : undefined) ?? (gp.freezable ? +gp.freezable.status !== 1 : undefined);
      if (mint === false) bad('contract', 'Dev vẫn in thêm token được (chưa bỏ quyền mint)', 70); else if (mint === true) good('contract', 'Đã bỏ quyền mint');
      if (frz === false) bad('contract', 'Dev có quyền đóng băng ví người mua', 70); else if (frz === true) good('contract', 'Không có quyền freeze');
    } else {
      const hp = n(sec.honeypot ?? sec.is_honeypot ?? gp.is_honeypot);
      if (hp === 1) bad('contract', 'Honeypot: mua được nhưng không bán được', 100); else if (hp === 0) good('contract', 'Không phải honeypot');
      if (n(gp.cannot_sell_all) === 1) bad('contract', 'Không bán hết được', 50);
      if (n(gp.hidden_owner) === 1) bad('contract', 'Contract có owner ẩn', 40);
      if (n(gp.is_open_source) === 0) bad('contract', 'Contract chưa verify mã nguồn', 25);
    }
    const bt = n(sec.buy_tax ?? gp.buy_tax), stx = n(sec.sell_tax ?? gp.sell_tax);
    if (bt > 0.1 || stx > 0.1) bad('contract', `Thuế mua ${p(bt || 0)}, bán ${p(stx || 0)}`, 45);
    const lock = n(sec.lock_summary?.lock_percent);
    if (sec.burn_status === 'burn' || lock >= 0.9) good('contract', 'LP đã đốt hoặc khoá');
    else if (lock >= 0 && lock < 0.5 && gi.launchpad_status !== 0) bad('contract', `Chỉ ${p(lock)} LP được khoá`, 35);

    /* 2. thanh khoản và dòng tiền */
    const liq = n(P.liquidity?.usd ?? gi.liquidity), mc = n(P.marketCap ?? P.fdv);
    if (liq < 5000) bad('market', `Thanh khoản rất mỏng (${'$' + Math.round(liq || 0).toLocaleString('en')})`, 40);
    else if (liq < 20000) bad('market', `Thanh khoản thấp ($${Math.round(liq / 1000)}K)`, 15);
    if (mc > 0 && liq > 0 && liq / mc < 0.03) bad('market', `Thanh khoản chỉ bằng ${p(liq / mc)} vốn hoá`, 15);
    const pr = gi.price || {}, bv = n(pr.buy_volume_1h), sv = n(pr.sell_volume_1h);
    if (bv > 0 && sv > bv * 1.6 && sv > 5000) bad('market', `1 giờ qua lực bán gấp ${(sv / bv).toFixed(1)} lần lực mua`, 20);
    else if (bv > sv * 1.6 && bv > 5000) good('market', `1 giờ qua lực mua gấp ${(bv / Math.max(sv, 1)).toFixed(1)} lần lực bán`);

    /* 3. người cầm token (engine) */
    const an = R.an;
    if (an && an.score != null) {
      const hard = an.gates.filter(g => g.hard), soft = an.gates.filter(g => !g.hard);
      hard.forEach(g => bad('holders', g.t, 65));
      soft.slice(0, 2).forEach(g => bad('holders', g.t, 22));
      if (an.rug && an.rug.drop >= 0.6) bad('holders', `Nếu nhóm ví đáng ngờ xả, giá có thể rơi ${p(an.rug.drop)}`, 35);
      if (an.band === 'CLEAN' && R.gi) good('holders', `${an.H.length} ví top là ${an.ops.length} người chơi độc lập, không thấy gom hàng`, 2);
      (an.side || []).slice(0, 1).forEach(s => bad('holders', `Có ví nghi là ví phụ của ${s.kol} mua sớm`, 30));
      if ((an.devLinked || []).length >= 2 && !R.fx) bad('holders', `${an.devLinked.length} ví top được nạp tiền từ phía dev`, 40);
    }
    const bun = n(st.top_bundler_trader_percentage), rat = n(st.top_rat_trader_percentage), fresh = n(st.fresh_wallet_rate), sn = n(st.top70_sniper_hold_rate);
    if (bun > 0.3) bad('holders', `Bot bundler chiếm ${p(bun)} volume`, 30); else if (bun > 0.12) bad('holders', `Bundler chiếm ${p(bun)} volume`, 12);
    if (rat > 0.1) bad('holders', `Ví insider chiếm ${p(rat)} volume`, 30);
    if (fresh > 0.3) bad('holders', `${p(fresh)} holder là ví mới tạo`, 18);
    if (sn > 0.15) bad('holders', `Sniper lúc mở bán vẫn cầm ${p(sn)}`, 20);
    const hc = n(gi.holder_count ?? gp.holder_count);
    if (hc >= 1000) good('holders', `${hc.toLocaleString('en')} holder`);

    /* 4. dev */
    const D = R.dev;
    const created = n(st.creator_created_count) || (D ? (n(D.inner_count) || 0) + (n(D.open_count) || 0) : NaN);
    const opened = D ? n(D.open_count) : n(dv.creator_open_count);
    if (created >= 15) {
      const r = opened >= 0 ? opened / created : NaN;
      bad('dev', `Dev đã tạo ${created} token${opened >= 0 ? `, chỉ ${opened} cái lên được sàn` : ''}`, r < 0.1 ? 35 : 18);
    } else if (created > 0 && created <= 3) good('dev', `Dev mới tạo ${created} token`);
    if (D?.dead >= 5) bad('dev', `${D.dead} token cũ của dev đã chết (vốn hoá dưới $5K)`, 25);
    const dh = n(st.dev_team_hold_rate || st.creator_hold_rate);
    if (dh > 0.1) bad('dev', `Dev và team còn giữ ${p(dh)}`, 30); else if (dh > 0.03) bad('dev', `Dev còn giữ ${p(dh)}`, 10);
    if (dv.creator_token_status === 'creator_close' && !(+dv.cto_flag)) bad('dev', 'Dev đã bán hết token', 8);
    if (+dv.cto_flag === 1) good('dev', 'Cộng đồng đã takeover (CTO)');
    if (n(D?.creator_ath_info?.ath_mc) >= 1e6 && D.creator_ath_info.ath_token !== R.ca) good('dev', `Dev từng có token lên ${'$' + (n(D.creator_ath_info.ath_mc) / 1e6).toFixed(1)}M`, 2);

    /* 5. cộng đồng */
    const rn = (dv.twitter_name_change_history || []).length;
    if (rn >= 2) bad('social', `Tài khoản X của dự án đã đổi tên ${rn} lần`, 25); else if (rn === 1) bad('social', 'Tài khoản X của dự án từng đổi tên', 8);
    if (n(dv.twitter_del_post_token_count) > 0) bad('social', `Dev từng xoá bài quảng bá ${dv.twitter_del_post_token_count} token`, 15);
    if (n(gi.image_dup_count) > 2) bad('social', `Logo bị dùng lại ở ${gi.image_dup_count} token khác`, 15);
    const lk = gi.link || {};
    if (n(dv.twitter_create_token_count) >= 20 && lk.twitter_username) bad('social', `Tài khoản X @${lk.twitter_username} bị gắn vào ${dv.twitter_create_token_count} token, có thể không phải X chính chủ của dự án`, 18);
    if (!lk.twitter_username && !lk.website && !lk.telegram && !(P.info?.socials || []).length) bad('social', 'Không có X, website hay Telegram', 15);

    /* 6. KOL và smart money */
    const kh = R.kolH || [];
    const holding = kh.filter(x => +x.balance > 0);
    if (holding.length >= 3) good('kol', `${holding.length} KOL đang cầm`, 2);
    const exited = kh.filter(x => +x.sell_amount_percentage > 0.7).length;
    if (kh.length >= 3 && exited / kh.length > 0.6) bad('kol', `${exited}/${kh.length} KOL đã chốt gần hết`, 20);
    const sm = n(gi.wallet_tags_stat?.smart_wallets);
    if (sm >= 3) good('kol', `${sm} ví smart money đang cầm`);
    /* X: Grok / twitterapi.io */
    const xn = R.xn;
    if (xn?.ok && xn.source === 'grok') {
      if (/không có/i.test(xn.buzz || '')) bad('social', 'Gần như không ai nói về token này trên X', 15);
      else if (/cao/i.test(xn.buzz || '')) good('social', `X đang bàn tán ${xn.buzz}`);
      if (/tiêu cực/i.test(xn.sentiment || '')) bad('social', 'Cảm xúc trên X đang tiêu cực', 15);
      (xn.red_flags || []).slice(0, 1).forEach(f => bad('social', 'Trên X: ' + f, 20));
    } else if (xn?.ok && xn.source === 'twitterapi') {
      if (!(xn.stats?.posts24h > 0)) bad('social', 'Không có bài nào nhắc tới token trên X trong 24 giờ', 15);
      else if (/cao/i.test(xn.buzz || '')) good('social', `X đang bàn tán ${xn.buzz} (${xn.stats.perH} bài mỗi giờ)`);
      (xn.red_flags || []).slice(0, 1).forEach(f => bad('social', 'Trên X: ' + f, 18));
    }
        /* RugCheck: mạng ví insider (nhóm ví chuyển token qua lại) */
    const rc = R.rc;
    if (rc?.insiderNetworks?.length && +rc.token?.supply) {
      const hold = rc.insiderNetworks.reduce((a, x) => a + (+x.currentHolding || 0), 0) / +rc.token.supply;
      const wallets = rc.insiderNetworks.reduce((a, x) => a + (+x.activeAccounts || 0), 0);
      if (hold >= 0.15) bad('holders', `RugCheck: ${wallets.toLocaleString("en")} ví insider liên kết đang giữ ${p(hold)}`, R.fx && R.fx.camp < 15 ? 15 : hold >= 0.3 ? 45 : 25);
    }
    if (rc?.rugged) bad('contract', 'RugCheck đánh dấu token đã bị rug', 100);
    /* 6b. đọc onchain từng ví */
    const fx = R.fx;
    if (fx && R.gi) {
      const camp = fx.camp / 100, sus = fx.suspects.length;
      if (camp >= 0.3) bad('holders', `Phe dev và bundle đang giữ ${p(camp)} cung`, 65);
      else if (camp >= 0.15) bad('holders', `Phe dev và bundle đang giữ ${p(camp)} cung`, 35);
      else if (camp < 0.05 && fx.covered > 20) good('holders', `Phe dev và bundle chỉ giữ ${p(camp)} cung`, 2);
      if (sus >= 3) bad('holders', `${sus} ví nghi là ví của dev (chung nguồn tiền, nhận token từ dev)`, sus >= 6 ? 50 : 35);
      else if (sus) bad('holders', `${sus} ví nghi là ví của dev`, 18);
      if (fx.dev?.sentTo?.length) bad('dev', `Dev đã chuyển token sang ${fx.dev.sentTo.length} ví khác`, 40);
      if (fx.dev?.firstSellAfter != null && fx.dev.firstSellAfter < 3600) bad('dev', `Dev bán token này chỉ ${Math.max(1, Math.round(fx.dev.firstSellAfter / 60))} phút sau khi mở`, 30);
      const dh = fx.devHist;
      if (dh && dh.old >= 3 && dh.rugRate >= 0.6) bad('dev', `${Math.round(dh.rugRate * 100)}% token cũ của dev đã chết hoặc bị rút thanh khoản`, dh.rugRate >= 0.85 ? 55 : 35);
      if (dh && dh.sellsKnown >= 2 && dh.quickDumps / dh.sellsKnown >= 0.6) bad('dev', `Dev bán trong 1 giờ đầu ở ${dh.quickDumps}/${dh.sellsKnown} token trước`, 35);
      if (fx.wash && fx.wash.share >= 0.25 && fx.wash.n >= 3) bad('market', `${p(fx.wash.share)} volume của top trader có dấu hiệu mua bán qua lại (wash trade)`, fx.wash.share >= 0.5 ? 40 : 22);
      if (fx.dumping.length >= 4) bad('holders', `${fx.dumping.length} ví lớn đang xả dần từng ít một`, 15);
      if (fx.twins.some(t => t.dev)) bad('holders', 'Có nhóm ví nạp cùng số tiền cùng lúc với ví phe dev', 25);
    }

    /* 7. độ phủ dữ liệu: thiếu GMGN thì không cho kết luận xanh */
    if (R.done && !R.gi) bad('data', 'GMGN đang giới hạn nên chưa có dữ liệu dev, KOL, nguồn tiền. Trang sẽ tự lấy lại', 26);
    return out;
  }

  function verdict(R) {
    const sig = signals(R);
    const bads = sig.filter(s => !s.good).sort((a, b) => b.sev - a.sev);
    const goods = sig.filter(s => s.good).sort((a, b) => (b.w || 1) - (a.w || 1));
    const worst = bads[0]?.sev || 0;
    const load = bads.reduce((s, b) => s + b.sev, 0);
    let score = Math.max(4, Math.round(100 - load * 0.55));
    if (R.an && R.an.score != null) score = Math.min(score, Math.round((score + R.an.score) / 2));
    if (!R.gi) score = Math.min(score, 64);
    let level = worst >= 60 || score < 40 ? 'red' : (worst >= 25 || score < 65) ? 'yellow' : 'green';
    if (R.an?.band === 'DANGER') level = 'red';
    const T = {
      red: ['Nguy hiểm', 'Tránh. Rủi ro mất tiền rất cao.'],
      yellow: ['Cẩn thận', 'Chỉ vào nhỏ, đặt cắt lỗ và theo dõi ví lớn.'],
      green: ['Tạm ổn', 'Chưa thấy dấu hiệu xấu lớn. Vẫn DYOR.'],
    }[level];
    const reasons = bads.slice(0, 3);
    if (reasons.length < 3) reasons.push(...goods.slice(0, 3 - reasons.length));
    return { level, title: T[0], action: T[1], score, reasons, bads, goods, all: sig };
  }

  root.SoiVerdict = { verdict, signals };
})(typeof window !== 'undefined' ? window : globalThis);
