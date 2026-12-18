# Degen Eye — memecoin x-ray

Paste a CA and see who really holds it: rug checks, holder bubble map, dev wallet and dev alts, KOL bags (with PnL), a 0–100 safety score. Live hot memecoins on Solana / BSC / Robinhood, KOL trade feed, smart money and a call-out tracker.

## Deploy (Vercel)
1. Import this repo at https://vercel.com/new
2. Deploy (a GMGN key is built into `js/api.js`, swap it via the ⚙ button on the page if needed)

Without a GMGN key the site still runs on DexScreener, GeckoTerminal, GoPlus, RugCheck and public RPC.

## Layout
- `index.html`: page shell. `css/app.css`: dark theme.
- `js/util.js`: shared helpers (DOM, number formatting, storage).
- `js/api.js`: every network call. GMGN is called from the browser (GMGN allows CORS) with a priority queue and a rate limit synced to `X-RateLimit-Remaining`; if GMGN rate-limits the key, the page falls back to DexScreener + GoPlus + RugCheck.
- `js/engine.js`: pure holder analysis. Clusters wallets into players (3-hop funding, token transfers, packs), dump impact 1-(R/(R+q))², 0–100 score, rug projection, KOL side wallets. Ideas from crawlscan and aiagentzoo (MIT).
- `js/forensics.js`: per-wallet onchain read: dev camp %, dev alts, holder classes, twin wallets, slow dumpers, wash trading.
- `js/verdict.js`: folds signals (contract, trading, holders, dev, community, KOLs) into a green / yellow / red verdict + top 3 reasons.
- `js/report.js`: x-rays a CA and renders the report. `js/share.js`: 1200×675 share card. `js/wallet.js`: wallet x-ray.
- `js/app.js`: hot board, KOL feed, watchlist, alerts (browser + Telegram), KOL list. `js/top.js`: top KOLs and smart money. `js/callout.js`: call-out tracker.
- `js/exchanges.js`: Solana CEX wallet list (source aiagentzoo, MIT).
- `api/*.js`: Vercel functions (GMGN proxy, X narrative, X call-outs, payments, Premium).

Alerts only run while the page is open. 24/7 alerts need a separate server or cron.

## X narrative and call-outs (optional)
Set these in Vercel → Settings → Environment Variables, then Redeploy:
- `XAI_API_KEY`: Grok key from https://console.x.ai (main narrative source, uses x_search). Optional `XAI_MODEL`.
- `TWITTERAPI_IO_KEY`: key(s) from https://twitterapi.io. Several keys can be comma-separated, the site rotates them. Powers the "From X" call-out tracker and is the narrative backup.
- `PUMPFUN_API_KEY`: optional, official Pump.fun API key for Pump.fun call-outs.

## Free and Premium ($88/month)

Without `PREMIUM_SECRET` every feature is open (no paywall). To start charging, go to Vercel → Settings → Environment Variables:

| Variable | Value |
|---|---|
| `PREMIUM_SECRET` | long random secret (changing it invalidates every old token) |
| `PAY_WALLET` | Solana wallet receiving USDC/SOL |
| `PAY_USD` | price per month, default 88 |
| `PREMIUM_CODES` | optional: gift or manual codes, like `CODE1:30,CODE2:7` (code:days) |

Payments: the user sends USDC or SOL to `PAY_WALLET` and pastes the tx signature; `/api/pay` reads the tx onchain and issues a Premium token that expires exactly 30 days after the tx (paying for several months adds every month). No database needed.

The full X narrative is locked server-side (free users only get a teaser). Everything else is locked in the UI.
