// tools/v2b-range.mjs — PART B (Phase V2-B1). Rules fixed BEFORE looking at
// results; this header is the rulebook.
// QUESTION. Does the held-out residual spread of the size curve differ
// materially by TVL tercile or by category group? Residuals are the
// leave-one-out log residuals of the size curve on the 128 tokened rows
// with a valid mcap (same table as V2-A). Spread is measured by the
// interquartile range (q75 - q25) of the residuals in log units.
// GROUPS (pre-set). TVL terciles: the 128 tokens split by TVL into three
// near-equal groups (low / mid / high). Category groups: every category
// with n >= 10 among the 128 is its own group; all other categories pool
// into "other".
// MATERIAL (pre-set). The spread differs materially if, in EITHER split,
// the largest group IQR divided by the smallest group IQR exceeds 1.25
// (a 25 percent difference).
// IF MATERIAL. Use group-specific range quantiles (the [q25, q75] of the
// group's own LOO residuals, per group, for both splits — TVL tercile
// takes precedence when both are material, because TVL is the value's
// only input; the category split is then reported but not used), validate
// them on held-out data (walk-forward coverage per group, with counts),
// and derive the label from the printed range width: high/low < 5x is
// "narrow range", 5x to 15x is "wide range", above 15x is "very wide
// range". The label is printed next to the range, not next to a
// confidence word.
// IF NOT MATERIAL. Replace "confidence" with a label that says what it
// measures: the data-check label, built from the row's data gaps only —
// "data: complete" (no gaps), "data: age missing", "data: 7-day change
// missing", "data: big 7-day move", joined with " + " when two apply
// (a row can carry at most the gaps the model records). The range width
// carries the uncertainty; no "high" is shown next to a wide range. The
// Reason column, the detail view, the legend and the filter follow the
// same label.
import { readFileSync, writeFileSync } from 'node:fs';

const SNAP = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const OUT = '/home/hatch/workspace/proyek/token-radar-01/v2b-range.json';

function sortedNums(a) { return a.slice().sort((x, y) => x - y); }
function median(a) {
  const s = sortedNums(a);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] * (hi - pos) + sorted[hi] * (pos - lo);
}
function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
function parseDay(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return daysFromCivil(y, m, d);
}

const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
const asOf = parseDay(snap.as_of);

// Token table (one row per distinct token, valid mcap only).
const byToken = new Map();
for (const p of snap.protocols) {
  if (p.gecko_id === null && p.symbol === null) continue;
  const key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
  let t = byToken.get(key);
  if (!t) { t = { mcaps: [], maxTvl: 0, row: null }; byToken.set(key, t); }
  if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
  if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.row = p; }
}
const tokens = [];
for (const [key, t] of [...byToken.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
  if (!t.mcaps.length || t.maxTvl <= 0 || !t.row) continue;
  const r = t.row;
  const listed = parseDay(r.listed_at);
  tokens.push({ slug: r.slug, category: r.category, mcap: median(t.mcaps), tvl: t.maxTvl,
    ageDays: listed !== null && asOf !== null ? asOf - listed : null });
}
function fitSize(ts) {
  const n = ts.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const t of ts) {
    const x = Math.log(t.tvl / 1e8), y = Math.log(t.mcap);
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  return { a: (sy - b * sx) / n, b };
}
// LOO residuals.
for (let i = 0; i < tokens.length; i++) {
  const rest = tokens.filter((_, j) => j !== i);
  const fit = fitSize(rest);
  const pred = Math.exp(fit.a + fit.b * Math.log(tokens[i].tvl / 1e8));
  tokens[i].resid = Math.log(tokens[i].mcap / pred);
}
console.log('LOO residuals: n=' + tokens.length + ', overall IQR ' +
  (quantile(sortedNums(tokens.map((t) => t.resid)), 0.75) - quantile(sortedNums(tokens.map((t) => t.resid)), 0.25)).toFixed(3) + ' log units');

function iqrOf(group) {
  const s = sortedNums(group.map((t) => t.resid));
  return { n: group.length, q25: quantile(s, 0.25), q75: quantile(s, 0.75),
    iqr: quantile(s, 0.75) - quantile(s, 0.25) };
}
function reportSplit(name, groups) {
  const stats = {};
  for (const g of Object.keys(groups).sort()) stats[g] = iqrOf(groups[g]);
  const iqrs = Object.values(stats).map((s) => s.iqr);
  const ratio = Math.max(...iqrs) / Math.min(...iqrs);
  console.log('\n' + name + ':');
  for (const g of Object.keys(stats).sort()) {
    const s = stats[g];
    console.log('  ' + g + ': n=' + s.n + ' q25=' + s.q25.toFixed(3) + ' q75=' + s.q75.toFixed(3) +
      ' IQR=' + s.iqr.toFixed(3) + ' (range factor x' + Math.exp(s.iqr).toFixed(2) + ')');
  }
  console.log('  max/min IQR ratio: ' + ratio.toFixed(3) + ' (material if > 1.25) => ' +
    (ratio > 1.25 ? 'MATERIAL' : 'not material'));
  return { stats, ratio, material: ratio > 1.25 };
}

// TVL terciles.
const byTvl = tokens.slice().sort((a, b) => a.tvl - b.tvl);
const third = Math.floor(tokens.length / 3);
const terciles = {
  'TVL low': byTvl.slice(0, third),
  'TVL mid': byTvl.slice(third, 2 * third),
  'TVL high': byTvl.slice(2 * third),
};
const tvlSplit = reportSplit('TVL terciles', terciles);
// Category groups: n >= 10 own group, rest pooled.
const catN = {};
for (const t of tokens) catN[t.category] = (catN[t.category] || 0) + 1;
const bigCats = Object.keys(catN).filter((c) => catN[c] >= 10).sort();
const catGroups = { other: [] };
for (const c of bigCats) catGroups[c] = [];
for (const t of tokens) {
  if (bigCats.includes(t.category)) catGroups[t.category].push(t);
  else catGroups.other.push(t);
}
const catSplit = reportSplit('Category groups (n>=10 own group, rest = other)', catGroups);

const material = tvlSplit.material || catSplit.material;
console.log('\nDecision: ' + (material ? 'MATERIAL — group-specific range quantiles' : 'NOT material — replace confidence with the data-check label'));

// If material, validate group quantiles on walk-forward data.
let wfValidation = null;
if (material) {
  const useTvl = tvlSplit.material;
  const dated = tokens.filter((t) => t.ageDays !== null)
    .sort((a, b) => b.ageDays - a.ageDays || (a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const train = dated.slice(0, half), test = dated.slice(half);
  const fit = fitSize(train);
  // Group of a test row, by the same rule as the split used.
  function groupOf(t) {
    if (useTvl) {
      const tvls = sortedNums(tokens.map((u) => u.tvl));
      const lo = quantile(tvls, 1 / 3), hi = quantile(tvls, 2 / 3);
      return t.tvl <= lo ? 'TVL low' : t.tvl <= hi ? 'TVL mid' : 'TVL high';
    }
    return bigCats.includes(t.category) ? t.category : 'other';
  }
  const stats = useTvl ? tvlSplit.stats : catSplit.stats;
  const perGroup = {};
  for (const t of test) {
    const g = groupOf(t);
    const s = stats[g];
    const pred = Math.exp(fit.a + fit.b * Math.log(t.tvl / 1e8));
    const r = Math.log(t.mcap / pred);
    (perGroup[g] = perGroup[g] || { n: 0, covered: 0 }).n++;
    if (r >= s.q25 && r <= s.q75) perGroup[g].covered++;
  }
  console.log('Walk-forward validation of group quantiles (fit on earlier half, test on later half):');
  wfValidation = {};
  for (const g of Object.keys(perGroup).sort()) {
    const pg = perGroup[g];
    const cov = pg.covered / pg.n;
    wfValidation[g] = { n: pg.n, covered: pg.covered, cov };
    console.log('  ' + g + ': n=' + pg.n + ' covered ' + pg.covered + ' (' + (100 * cov).toFixed(1) + '% of a stated 50% interval)');
  }
}

const summary = { n: tokens.length, tvlSplit, catSplit, material,
  useTvlSplit: material ? tvlSplit.material : null, wfValidation };
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log('\nwrote ' + OUT);
