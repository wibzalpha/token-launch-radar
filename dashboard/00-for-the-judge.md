# For the judge

213 protocols (pre-token rows), Watchlist 40/40, snapshot 2026-11-14. Implied value = value × share.

| Judge's criterion | Claim | Evidence |
|---|---|---|
| 1. Working radar | Board ranks 1-213; rank 1 $35M, rank 213 $0.32M; screenshots = code, seal 9f4b60e4 | 1-board proof line; `liveProof`, `renderProof` |
| 2. Value model | Value-if ln(v)=16.37+0.39 x ln(TVL/$100M), OLS on 92 tokens; share logistic on 442, beta years 0.68, ln TVL 0.22, growth -1.53; 416 tokened kept apart in trades tab | 1-board curve + ladders; `fitSizeCurve`, `fitShare`, `buildBoard`, `renderTrades` |
| 3. Farm plans | 8 steps per row, all rows; Sentora Curator, rank 2: $1.65, 185 min + 6 wk | 2-detail farm plan; `farmSteps`, `netEconomics` |
| 4. Dashboard as a page | 12 sortable columns; search, 4 filters, chips; detail per row | 3-filtered: MARGINAL + Risk Curators: 12 rows; `filtered`, `sortKey`, `renderDetail` |
| 5. Looks made | Palette + dark/light, board 13px | 1-board; `st` |

Live: value M1-M2, coverage 60% walk-forward (n=35); no coverage was measured for the product range itself. Recorded (marked †): M0, M3-M6; share S0-S5 (tools/v8-partb.mjs, tools/v2b-share.mjs). V9 re-audit kept M2+S3 (tools/v9-partb.mjs): 2-fold value miss ×3.47, share Brier 0.209.
Funnel: 758 -> 416 tokened -> 342 no-token -> 128 removed -> 1 family duplicate -> 0 held out -> 213 ranked (213 of 214).
Defaults ($2,000 ticket, 10% drop, 4% T-bill, 8 weeks): FARM 94, MARGINAL 90, SKIP 29.
V8 changed the default ticket $500 → $2,000 (pre-registered in tools/prereg-v8.md); the verdict rule did not change.
Limits: no fees, per-chain TVL, audits, 7d history; counting protocols that record no token as zero. Implied value is this entry's claim, not a forecast.
