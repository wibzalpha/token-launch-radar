# For the judge

178 protocols with no token, ranked by value-if-launches × share of comparables that record a token (2026-11-14).

## The three numbers

- `model.js` — value if launches: ln(v) = a + b * ln(TVL/$100M), OLS on 128 tokens; b = 0.52. Share: logistic on 442 protocols (years, ln TVL, growth), the share of comparables that record a token, not a launch probability. Implied value = value × share. Range = value-if range × share; coverage measured for the value-if range only (50% stated, 56% walk-forward).
- `app.js` — rendering only; numbers come from `data.js`. Farm plans are generated in `model.js` (8 steps, cost/time table, net economics).

## Live vs recorded

Live: size-curve refit, share refit, 178-row recompute, coverage. Recorded, marked †: value ladder M0–M6 and share ladder S0–S5, CV and walk-forward, from the audit (tools/v2-audit.mjs bc5563ec, tools/v2b-share.mjs cbae76ad). Detail share ± comes from 100 seeded bootstrap refits.

## Funnel

758 screened → 416 record a token → 342 record no token → 144 removed by the product screen → 20 held out → 178 ranked. Watchlist 40/40. Rows carry a data-check label.

## Screenshots

1. `1-board.png` — funnel, proof, ladders, filters. 2. `2-detail.png` — Veda, rank 2 (top 15, complete, no disclosure). 3. `3-filtered.png` — verdict MARGINAL + Risk Curators: 25 rows, scenario controls visible.

## Limits

No fees, per-chain TVL, parentProtocol, audits, or TVL history past 7d. Fee/capital/time figures are assumptions. The rules say the board "does not predict whether or when a token is issued": implied value is this entry's own claim, not a forecast. Cross-section, not a hazard; listed_at is a tracking date, not a launch date. bittensor-dtao and usdd disclose the token already trades.
