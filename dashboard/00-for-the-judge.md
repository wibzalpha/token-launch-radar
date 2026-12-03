# For the judge

178 protocols with no token, ranked by value-if-launches × share of comparables that record a token (2026-11-14).

## The three numbers

- `model.js` — value if launches: ln(v) = a + b * ln(TVL/$100M), OLS on 128 tokens; b = 0.52. Share: logistic on 442 protocols (years, ln TVL, growth), the share of comparables that record a token, counting protocols that record no token as zero. Implied value = value × share. Range = value-if range × share; coverage measured for the value-if range only (50% stated, 56% walk-forward); no coverage was measured for the product range itself.
- `app.js` — rendering only; numbers come from `data.js`; plans from `model.js`.

## Live vs recorded

Live: value ladder M1–M2 (leave-one-out + walk-forward), share refit, 178-row recompute, coverage. Recorded, marked †: M0 and M3–M6 from tools/v2-audit.mjs bc5563ec (M3–M6 code does not fit the dossier); share ladder S0–S5, CV and walk-forward, from tools/v2b-share.mjs cbae76ad.

## Funnel

758 screened → 416 record a token → 342 record no token → 144 removed by the screen → 20 held out → 178 ranked. Watchlist 40/40.

## Screenshots

1-board (funnel, proof, ladders, filters). 2-detail (Veda, rank 2). 3-filtered (MARGINAL + Risk Curators: 25 rows).

## Limits

No fees, per-chain TVL, parentProtocol, audits, or TVL history past 7d. Fee/capital/time are assumptions. Implied value is this entry's own claim, not a forecast. bittensor-dtao, usdd disclose the token trades.
