/* Degen Eye verdict — folds every signal into a green / yellow / red verdict with reasons.
 * Pure: only reads data already loaded in R, no network.
 * Each signal: {t: sentence, sev: severity 0–100 (higher = worse), good: true if it is a plus, area} */
(function (root) {
  'use strict';
  const n = v => (v === null || v === undefined || v === '') ? NaN : +v;
  const p = x => (x * 100).toFixed(x < 0.1 ? 1 : 0) + '%';

  function signals(R) {
    const out = [], bad = (area, t, sev) => out.push({ area, t, sev }), good = (area, t, w = 1) => out.push({ area, t, sev: 0, good: true, w });
    const gi = R.gi || {}, st = gi.stat || {}, dv = gi.dev || {}, sec = R.sec || {}, gp = R.gp || {}, P = R.P || {};
    const sol = R.chain === 'solana';

    /* 1. contract */
    if (sol) {
      const mint = sec.renounced_mint ?? (R.rpc ? !R.rpc.mintAuth : undefined) ?? (gp.mintable ? +gp.mintable.status !== 1 : undefined);
      const frz = sec.renounced_freeze_account ?? (R.rpc ? !R.rpc.freezeAuth : undefined) ?? (gp.freezable ? +gp.freezable.status !== 1 : undefined);
      if (mint === false) bad('contract', 'Dev can still print more tokens (mint not revoked)', 70); else if (mint === true) good('contract', 'Mint revoked');
      if (frz === false) bad('contract', 'Dev can freeze your wallet', 70); else if (frz === true) good('contract', 'No freeze authority');
    } else {
      const hp = n(sec.honeypot ?? sec.is_honeypot ?? gp.is_honeypot);
      if (hp === 1) bad('contract', 'Honeypot: you can buy but you can’t sell', 100); else if (hp === 0) good('contract', 'Not a honeypot');
      if (n(gp.cannot_sell_all) === 1) bad('contract', 'Can’t sell your full bag', 50);
      if (n(gp.hidden_owner) === 1) bad('contract', 'Contract has a hidden owner', 40);
      if (n(gp.is_open_source) === 0) bad('contract', 'Contract source not verified', 25);
    }
    const bt = n(sec.buy_tax ?? gp.buy_tax), stx = n(sec.sell_tax ?? gp.sell_tax);
    if (bt > 0.1 || stx > 0.1) bad('contract', `Buy tax ${p(bt || 0)}, sell tax ${p(stx || 0)}`, 45);
    const lock = n(sec.lock_summary?.lock_percent);
    if (sec.burn_status === 'burn' || lock >= 0.9) good('contract', 'LP burned or locked');
    else if (lock >= 0 && lock < 0.5 && gi.launchpad_status !== 0) bad('contract', `Only ${p(lock)} of LP is locked`, 35);

    /* 2. liquidity and flows */
    const liq = n(P.liquidity?.usd ?? gi.liquidity), mc = n(P.marketCap ?? P.fdv);
    if (liq < 5000) bad('market', `Liquidity is paper thin (${'$' + Math.round(liq || 0).toLocaleString('en')})`, 40);
    else if (liq < 20000) bad('market', `Low liquidity ($${Math.round(liq / 1000)}K)`, 15);
    if (mc > 0 && liq > 0 && liq / mc < 0.03) bad('market', `Liquidity is only ${p(liq / mc)} of mcap`, 15);
    const pr = gi.price || {}, bv = n(pr.buy_volume_1h), sv = n(pr.sell_volume_1h);
    if (bv > 0 && sv > bv * 1.6 && sv > 5000) bad('market', `Last 1h: sells are ${(sv / bv).toFixed(1)}x the buys`, 20);
    else if (bv > sv * 1.6 && bv > 5000) good('market', `Last 1h: buys are ${(bv / Math.max(sv, 1)).toFixed(1)}x the sells`);

    /* 3. holders (engine) */
    const an = R.an;
    if (an && an.score != null) {
      const hard = an.gates.filter(g => g.hard), soft = an.gates.filter(g => !g.hard);
      hard.forEach(g => bad('holders', g.t, 65));
      soft.slice(0, 2).forEach(g => bad('holders', g.t, 22));
      if (an.rug && an.rug.drop >= 0.6) bad('holders', `If the sus wallets dump, price can nuke ${p(an.rug.drop)}`, 35);
      if (an.band === 'CLEAN' && R.gi) good('holders', `${an.H.length} top wallets are ${an.ops.length} independent players, no bundling spotted`, 2);
      (an.side || []).slice(0, 1).forEach(s => bad('holders', `A suspected side wallet of ${s.kol} bought early`, 30));
      if ((an.devLinked || []).length >= 2 && !R.fx) bad('holders', `${an.devLinked.length} top wallets were funded from the dev side`, 40);
    }
    const bun = n(st.top_bundler_trader_percentage), rat = n(st.top_rat_trader_percentage), fresh = n(st.fresh_wallet_rate), sn = n(st.top70_sniper_hold_rate);
    if (bun > 0.3) bad('holders', `Bundler bots are ${p(bun)} of volume`, 30); else if (bun > 0.12) bad('holders', `Bundlers are ${p(bun)} of volume`, 12);
    if (rat > 0.1) bad('holders', `Insider wallets are ${p(rat)} of volume`, 30);
    if (fresh > 0.3) bad('holders', `${p(fresh)} of holders are fresh wallets`, 18);
    if (sn > 0.15) bad('holders', `Launch snipers still hold ${p(sn)}`, 20);
    const hc = n(gi.holder_count ?? gp.holder_count);
    if (hc >= 1000) good('holders', `${hc.toLocaleString('en')} holder`);

    /* 4. dev */
    const D = R.dev;
    const created = n(st.creator_created_count) || (D ? (n(D.inner_count) || 0) + (n(D.open_count) || 0) : NaN);
    const opened = D ? n(D.open_count) : n(dv.creator_open_count);
    if (created >= 15) {
      const r = opened >= 0 ? opened / created : NaN;
      bad('dev', `Dev launched ${created} tokens${opened >= 0 ? `, only ${opened} ever migrated` : ''}`, r < 0.1 ? 35 : 18);
    } else if (created > 0 && created <= 3) good('dev', `Dev only launched ${created} tokens`);
    if (D?.dead >= 5) bad('dev', `${D.dead} of the dev’s old tokens are dead (mcap under $5K)`, 25);
    const dh = n(st.dev_team_hold_rate || st.creator_hold_rate);
    if (dh > 0.1) bad('dev', `Dev and team still hold ${p(dh)}`, 30); else if (dh > 0.03) bad('dev', `Dev still holds ${p(dh)}`, 10);
    if (dv.creator_token_status === 'creator_close' && !(+dv.cto_flag)) bad('dev', 'Dev sold the whole bag', 8);
    if (+dv.cto_flag === 1) good('dev', 'Community takeover (CTO)');
    if (n(D?.creator_ath_info?.ath_mc) >= 1e6 && D.creator_ath_info.ath_token !== R.ca) good('dev', `Dev has a past token that hit ${'$' + (n(D.creator_ath_info.ath_mc) / 1e6).toFixed(1)}M`, 2);

    /* 5. community */
    const rn = (dv.twitter_name_change_history || []).length;
    if (rn >= 2) bad('social', `Project X account was renamed ${rn} times`, 25); else if (rn === 1) bad('social', 'Project X account was renamed before', 8);
    if (n(dv.twitter_del_post_token_count) > 0) bad('social', `Dev deleted promo posts for ${dv.twitter_del_post_token_count} tokens`, 15);
    if (n(gi.image_dup_count) > 2) bad('social', `Logo is recycled on ${gi.image_dup_count} other tokens`, 15);
    const lk = gi.link || {};
    if (n(dv.twitter_create_token_count) >= 20 && lk.twitter_username) bad('social', `X account @${lk.twitter_username} is attached to ${dv.twitter_create_token_count} tokens, probably not the real project account`, 18);
    if (!lk.twitter_username && !lk.website && !lk.telegram && !(P.info?.socials || []).length) bad('social', 'No X, website or Telegram', 15);

    /* 6. KOLs and smart money */
    const kh = R.kolH || [];
    const holding = kh.filter(x => +x.balance > 0);
    if (holding.length >= 3) good('kol', `${holding.length} KOLs holding`, 2);
    const exited = kh.filter(x => +x.sell_amount_percentage > 0.7).length;
    if (kh.length >= 3 && exited / kh.length > 0.6) bad('kol', `${exited}/${kh.length} KOLs already took most profit`, 20);
    const sm = n(gi.wallet_tags_stat?.smart_wallets);
    if (sm >= 3) good('kol', `${sm} smart money wallets holding`);
    /* X: Grok / twitterapi.io */
    const xn = R.xn;
    if (xn?.ok && xn.source === 'grok') {
      if (/^(dead|none)/i.test(xn.buzz || '')) bad('social', 'Basically nobody on X is talking about this', 15);
      else if (/high/i.test(xn.buzz || '')) good('social', `X buzz is ${xn.buzz}`);
      if (/bearish|negative/i.test(xn.sentiment || '')) bad('social', 'X sentiment is bearish', 15);
      (xn.red_flags || []).slice(0, 1).forEach(f => bad('social', 'On X: ' + f, 20));
    } else if (xn?.ok && xn.source === 'twitterapi') {
      if (!(xn.stats?.posts24h > 0)) bad('social', 'Zero X posts about this token in 24h', 15);
      else if (/high/i.test(xn.buzz || '')) good('social', `X buzz is ${xn.buzz} (${xn.stats.perH} posts an hour)`);
      (xn.red_flags || []).slice(0, 1).forEach(f => bad('social', 'On X: ' + f, 18));
    }
        /* RugCheck: insider networks (wallet groups passing tokens around) */
    const rc = R.rc;
    if (rc?.insiderNetworks?.length && +rc.token?.supply) {
      const hold = rc.insiderNetworks.reduce((a, x) => a + (+x.currentHolding || 0), 0) / +rc.token.supply;
      const wallets = rc.insiderNetworks.reduce((a, x) => a + (+x.activeAccounts || 0), 0);
      if (hold >= 0.15) bad('holders', `RugCheck: ${wallets.toLocaleString("en")} linked insider wallets hold ${p(hold)}`, R.fx && R.fx.camp < 15 ? 15 : hold >= 0.3 ? 45 : 25);
    }
    if (rc?.rugged) bad('contract', 'RugCheck flags this token as rugged', 100);
    /* 6b. onchain read of every wallet */
    const fx = R.fx;
    if (fx && R.gi) {
      const camp = fx.camp / 100, sus = fx.suspects.length;
      if (camp >= 0.3) bad('holders', `Dev camp + bundles hold ${p(camp)} of supply`, 65);
      else if (camp >= 0.15) bad('holders', `Dev camp + bundles hold ${p(camp)} of supply`, 35);
      else if (camp < 0.05 && fx.covered > 20) good('holders', `Dev camp + bundles only hold ${p(camp)} of supply`, 2);
      if (sus >= 3) bad('holders', `${sus} wallets look like dev alts (same funding, got tokens from dev)`, sus >= 6 ? 50 : 35);
      else if (sus) bad('holders', `${sus} wallets look like dev alts`, 18);
      if (fx.dev?.sentTo?.length) bad('dev', `Dev moved tokens to ${fx.dev.sentTo.length} other wallets`, 40);
      if (fx.dev?.firstSellAfter != null && fx.dev.firstSellAfter < 3600) bad('dev', `Dev started selling just ${Math.max(1, Math.round(fx.dev.firstSellAfter / 60))} min after launch`, 30);
      const dh = fx.devHist;
      if (dh && dh.old >= 3 && dh.rugRate >= 0.6) bad('dev', `${Math.round(dh.rugRate * 100)}% of the dev’s old tokens are dead or got rugged`, dh.rugRate >= 0.85 ? 55 : 35);
      if (dh && dh.sellsKnown >= 2 && dh.quickDumps / dh.sellsKnown >= 0.6) bad('dev', `Dev dumped within the first hour on ${dh.quickDumps}/${dh.sellsKnown} past tokens`, 35);
      if (fx.wash && fx.wash.share >= 0.25 && fx.wash.n >= 3) bad('market', `${p(fx.wash.share)} of top trader volume looks like wash trading`, fx.wash.share >= 0.5 ? 40 : 22);
      if (fx.dumping.length >= 4) bad('holders', `${fx.dumping.length} big wallets are slow-dumping`, 15);
      if (fx.twins.some(t => t.dev)) bad('holders', 'A wallet group got funded the same amount at the same time as the dev camp', 25);
    }

    /* 7. data coverage: no GMGN, no green verdict */
    if (R.done && !R.gi) bad('data', 'Deep scan still loading, the score can still move', 26);
    return out;
  }

  // big established tokens (WSOL, majors, large caps): memecoin heuristics like "X account tied to many tokens"
  // or "one holder can nuke the pool" are false alarms there, keep only contract-level risks
  function isMajor(R) {
    const P = R.P || {}, mc = +(P.marketCap || P.fdv || R.gi?.market_cap || 0), liq = +(P.liquidity?.usd || 0);
    const sym = String(P.baseToken?.symbol || R.gi?.symbol || '').toUpperCase();
    const MAJ = ['SOL', 'WSOL', 'USDC', 'USDT', 'WBNB', 'BNB', 'ETH', 'WETH', 'BTCB', 'WBTC', 'CBBTC', 'JITOSOL', 'MSOL', 'JUP', 'BONK', 'WIF', 'PYTH', 'RAY', 'JTO'];
    return MAJ.includes(sym) || (mc >= 200e6 && liq >= 2e6);
  }
  function verdict(R) {
    let sig = signals(R);
    if (isMajor(R)) {
      sig = sig.filter(s => s.good || s.area === 'contract' || s.area === 'market' && !/paper thin|Low liquidity|only .* of mcap/.test(s.t));
      sig.push({ area: 'market', t: 'Established large-cap token, memecoin rug checks don’t really apply', sev: 0, good: true, w: 3 });
    }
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
      red: ['AVOID', 'Stay away. High chance you get rekt.'],
      yellow: ['WAIT', 'Not clean yet. Watch the whales, and if you go, size small with a stop.'],
      green: ['APE', 'No major red flags. Size it like you can lose it. DYOR, not financial advice.'],
    }[level];
    const reasons = bads.slice(0, 3);
    if (reasons.length < 3) reasons.push(...goods.slice(0, 3 - reasons.length));
    return { level, title: T[0], action: T[1], score, reasons, bads, goods, all: sig };
  }

  root.SoiVerdict = { verdict, signals };
})(typeof window !== 'undefined' ? window : globalThis);
