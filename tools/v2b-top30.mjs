// tools/v2b-top30.mjs — PART A6 (Phase V2-B1). Before/after top 30 for the
// candidate product (value-if-launched x share). Coefficients and range
// quantiles are READ from v2b-share.json (the audit's output), not refit
// here; features come from the board built by dashboard/model.js.
// Share formula (winner S3): sigmoid(b0 + b1*years + b2*ln(TVL/100M) +
// b3*growth), years = ageDays/365.25, ageDays null or cohort -> the audit's
// median years; growth = clamp(change_7d,-50,100)/100, null -> 0.
// Product range: product x exp([q25,q75]) of the LOO product residuals.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { farmSteps } from './playbooks.mjs';

const require = createRequire(import.meta.url);
const SNAP = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const AUDIT = '/home/hatch/workspace/proyek/token-radar-01/v2b-share.json';
const OUT = '/home/hatch/workspace/proyek/token-radar-01/v2b-top30.json';

const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
const audit = JSON.parse(readFileSync(AUDIT, 'utf8'));
const [b0, b1, b2, b3] = audit.winnerCoefficients.beta;
const medYears = audit.winnerCoefficients.medYears;
const q25 = audit.looProduct.q.q25, q75 = audit.looProduct.q.q75;
console.log('winner S3 beta:', [b0, b1, b2, b3].map((x) => x.toFixed(4)).join(', '),
  '| median years', medYears.toFixed(2), '| product range q25/q75:', q25.toFixed(3), q75.toFixed(3));

// Build the board with the repo's model.js (same code as main.ts uses).
await import('/home/hatch/workspace/token-radar/dashboard/model.js');
const M = globalThis.RadarModel;
const { rows: boardRows, radar } = M.buildBoard(snap, { stepsFn: farmSteps });
console.log('board rows:', boardRows.length, '| top value-if-launched:', boardRows[0].implied_value_usd);

const tvlBySlug = new Map(snap.protocols.map((p) => [p.slug, p.tvl_usd]));
const chgBySlug = new Map(snap.protocols.map((p) => [p.slug, p.change_7d]));
const listedBySlug = new Map(snap.protocols.map((p) => [p.slug, p.listed_at]));
function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
function sigmoid(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }

const enriched = boardRows.map((r) => {
  const tvl = tvlBySlug.get(r.slug);
  const chg = chgBySlug.get(r.slug);
  const listed = listedBySlug.get(r.slug);
  // ageDays comes from the radar rows; find it there.
  const radarRow = radar.rows.find((x) => x[0] === r.slug);
  const ageDays = radarRow[5];
  // Same cohort handling as the audit: a 2025-05-20 listing is treated as
  // age-unknown and takes the median years.
  const years = (ageDays !== null && listed !== '2025-05-20') ? ageDays / 365.25 : medYears;
  const growth = (typeof chg === 'number' ? clamp(chg, -50, 100) : 0) / 100;
  const share = sigmoid(b0 + b1 * years + b2 * Math.log(tvl / 1e8) + b3 * growth);
  const product = Math.max(1, Math.round(r.implied_value_usd * share));
  return {
    slug: r.slug, name: r.name, rankV2: r.rank,
    valueIf: r.implied_value_usd, share, product,
    low: Math.max(1, Math.round(product * Math.exp(q25))),
    high: Math.max(product, Math.round(product * Math.exp(q75))),
    years, growth, tvl,
  };
});
// Rank by product (implied desc, TVL desc, slug asc — same tie-break).
const byProduct = enriched.slice().sort((a, b) =>
  (b.product - a.product) || (b.tvl - a.tvl) || (a.slug < b.slug ? -1 : 1));
byProduct.forEach((r, i) => { r.rankProduct = i + 1; });
const moved10 = enriched.filter((r) => Math.abs(r.rankProduct - r.rankV2) > 10).length;
// Spearman rank correlation between product rank and TVL rank.
const byTvl = enriched.slice().sort((a, b) => (b.tvl - a.tvl) || (a.slug < b.slug ? -1 : 1));
const tvlRank = new Map(byTvl.map((r, i) => [r.slug, i + 1]));
const n = enriched.length;
let d2 = 0;
for (const r of enriched) { const d = r.rankProduct - tvlRank.get(r.slug); d2 += d * d; }
const spearman = 1 - (6 * d2) / (n * (n * n - 1));
// Spearman between product rank and v2 rank.
let d2v = 0;
for (const r of enriched) { const d = r.rankProduct - r.rankV2; d2v += d * d; }
const spearmanV2 = 1 - (6 * d2v) / (n * (n * n - 1));

console.log('\nTop 30 by PRODUCT (value-if-launched x share):');
console.log('rank | name | value-if | share | product | range | v2 rank');
for (const r of byProduct.slice(0, 30)) {
  console.log(String(r.rankProduct).padStart(2), '|', r.name, '| $' + r.valueIf.toLocaleString('en-US'),
    '| ' + (100 * r.share).toFixed(1) + '%', '| $' + r.product.toLocaleString('en-US'),
    '| $' + r.low.toLocaleString('en-US') + '–$' + r.high.toLocaleString('en-US'),
    '| v2 #' + r.rankV2);
}
console.log('\nRows that moved >10 places (product rank vs v2 rank):', moved10, 'of', n);
console.log('Spearman(product rank, TVL rank):', spearman.toFixed(3));
console.log('Spearman(product rank, v2 rank):', spearmanV2.toFixed(3));
console.log('Share distribution over the board: min ' + (100 * Math.min(...enriched.map((r) => r.share))).toFixed(1) +
  '% | median ' + (100 * enriched.map((r) => r.share).sort((a, b) => a - b)[Math.floor(n / 2)]).toFixed(1) +
  '% | max ' + (100 * Math.max(...enriched.map((r) => r.share))).toFixed(1) + '%');

writeFileSync(OUT, JSON.stringify({ top30: byProduct.slice(0, 30), moved10, spearman, spearmanV2,
  shareMin: Math.min(...enriched.map((r) => r.share)),
  shareMed: enriched.map((r) => r.share).sort((a, b) => a - b)[Math.floor(n / 2)],
  shareMax: Math.max(...enriched.map((r) => r.share)) }, null, 2) + '\n');
console.log('wrote ' + OUT);
