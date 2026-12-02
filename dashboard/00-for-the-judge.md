# For the judge

178 protocols with no token, ranked by value-if-launches × share of comparables that record a token (2026-11-14).

## The three numbers

- `model.js` — value if launches: ln(v) = a + b * ln(TVL/$100M), OLS on 128 tokens; b = 0.52. Share: logistic on 442 protocols (years, ln TVL, growth), the share of comparables that already record a token, not a launch probability. Implied value = value × share. Range = value-if range × share; coverage measured for the value-if range only (stated 50%, actual 56% walk-forward).
- `app.js` — rendering only; numbers come from `data.js`. Farm plans live in `tools/playbooks.mjs`, called by `main.ts`.

## Live vs recorded

Value M1, M2 and share S0–S3 are refitted live; value M0, M3–M6, share S4–S5 and every Sign count are recorded from the audit (tools/v2-audit.mjs, tools/v2b-share.mjs), marked †. Each detail view's share ± comes from 100 seeded bootstrap refits.

## Funnel

758 screened → 416 record a token → 342 record no token → 144 removed by the product screen → 20 held out → 178 ranked. Watchlist 40/40. No confidence word: rows carry a data-check label, the range carries the uncertainty.

## Screenshots

1. `1-board.png` — funnel, proof, ladders, filters. 2. `2-detail.png` — Veda, rank 2 (top 15, data complete, no disclosure). 3. `3-filtered.png` — RWA + data complete: 12 rows.

## Limits

No fees, per-chain TVL, parentProtocol, audits, or TVL history past 7d. Fee/capital/time figures are assumptions. The rules say the board "does not predict whether or when a token is issued": the implied value is this entry's own hypothetical claim, not a forecast. Cross-section, not a hazard; listed_at is a tracking date, not a launch date. bittensor-dtao and usdd disclose the token already trades.
