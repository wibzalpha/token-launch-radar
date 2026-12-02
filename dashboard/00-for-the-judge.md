# For the judge

A token launch radar: 178 protocols that record no token, ranked by what a token
would be worth if the record stayed as it is. Snapshot 2026-11-14.

## Files

- `model.js` — valuation and farm plans. `ln(implied) = a + b * ln(TVL/$100M)`,
  fitted by OLS to the 128 tokens that trade (mcap = median across a token's
  rows, TVL = its largest row's TVL). b = 0.52: the value grows slower than
  TVL. Range = central 50% of leave-one-out residuals. Category, growth,
  years listed and chain count were tested; none lowered held-out error, so
  none enters the value. Farm plans: six playbooks.
- `app.js` — rendering only. Every number comes from `data.js` (same
  `model.js` via `main.ts`). The page refits the curve live.

## Funnel (computed by the page)

758 screened → 416 record a token (set aside) → 342 record no token → 144
removed by the product screen → 20 held out → 178 ranked. Watchlist 40/40.

## Screenshots

1. `1-board.png` — first screen: funnel, live proof, filters, board rows.
2. `2-detail.png` — Veda, rank 3 (highest high-confidence row in top 15, no disclosure, no extreme 7-day move).
3. `3-filtered.png` — confidence high + category RWA: 12 rows.

## Held out

Above the floor + records no token + not on the sealed watchlist → held out,
not valued (the watchlist leaves it out for a reason the snapshot does not
show). 20 rows.

## Limits

The snapshot has no fees, per-chain TVL, parentProtocol, audits, or TVL history
beyond 7d. Fee/capital/time figures are assumptions. Implied value is this
entry's own claim, not a prediction of whether or when a token is issued.
Two detail views (bittensor-dtao, usdd) disclose the token already trades;
the disclosures never feed the valuation.
