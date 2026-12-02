# For the judge

178 protocols with no token, ranked by what a token would be worth if the record stayed as it is (2026-11-14 snapshot).

## Files

- `model.js` — valuation and share. Farm plans live in `tools/playbooks.mjs`, called by `main.ts`. `ln(implied) = a + b * ln(TVL/$100M)`, OLS on 128 tokens that trade; b = 0.52, so value grows slower than TVL. Range: central 50% of LOO residuals. Category, growth, years, chain count tested, dropped: none lowered held-out error.
- Share: a second model in `model.js`, logistic on 442 protocols (years, ln TVL, growth), the share of comparable protocols that already record a token, not a launch probability; it does NOT multiply into the implied value: the rules say the board "does not predict whether or when a token is issued", so value × share is neither the value if a token launches nor an expected value.
- `app.js` — rendering only; numbers come from `data.js` (same `model.js` via `main.ts`). Both models refitted live; both ladders on screen.

## Funnel

758 screened → 416 record a token → 342 record no token → 144 removed by the product screen → 20 held out (above the floor, records no token, not on the sealed watchlist) → 178 ranked. Watchlist 40/40. No confidence word: rows carry a data-check label, the range carries the uncertainty.

## Screenshots

1. `1-board.png` — funnel, proof, ladders, filters. 2. `2-detail.png` — Veda, rank 3 (top 15, data complete, no disclosure). 3. `3-filtered.png` — RWA + data complete: 12 rows.

## Limits

No fees, per-chain TVL, parentProtocol, audits, or TVL history past 7d. Fee/capital/time figures are assumptions. Implied value is this entry's own claim, not a prediction of whether or when a token is issued. bittensor-dtao and usdd disclose the token already trades.
