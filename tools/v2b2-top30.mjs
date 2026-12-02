// tools/v2b2-top30.mjs — PART C (Phase V2-B2). Before/after top 30 for the
// adopted product ranking vs the V2-B1 board, rank moves, Spearman rank
// correlation with TVL order, and the farm-plan dependency diff (capital
// tier follows rank; farm-plan TEXT is unchanged in this phase).
// Reads the V2-B1 baseline (board + data) and the fresh /tmp build (out1).
// Usage: node tools/v2b2-top30.mjs  (after tools/check.mjs rebuilt out1)
import { readFileSync, writeFileSync } from 'node:fs';

const OLD_BOARD = '/home/hatch/workspace/proyek/token-radar-01/v2b1-baseline/board-v2b1.json';
const OLD_DATA = '/home/hatch/workspace/proyek/token-radar-01/v2b1-baseline/data-v2b1.js';
const OUT = '/tmp/token-radar-check/out1';
const DEST = '/home/hatch/workspace/proyek/token-radar-01/v2b2-top30.json';

const oldBoard = JSON.parse(readFileSync(OLD_BOARD, 'utf8'));
const oldRadar = JSON.parse(readFileSync(OLD_DATA, 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const newBoard = JSON.parse(readFileSync(OUT + '/board.json', 'utf8'));
const newRadar = JSON.parse(readFileSync(OUT + '/data.js', 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));

const oldBySlug = {};
for (const r of oldRadar.rows) oldBySlug[r[0]] = r;
const oldRank = {};
oldBoard.rows.forEach((r) => { oldRank[r.slug] = r.rank; });
// TVL rank: rank by TVL descending, slug tiebreak.
const byTvl = oldRadar.rows.slice().sort((a, b) => b[3] - a[3] || (a[0] < b[0] ? -1 : 1));
const tvlRank = {};
byTvl.forEach((r, i) => { tvlRank[r[0]] = i + 1; });

function spearman(x, y) {
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxy / Math.sqrt(sxx * syy);
}

const top30 = newRadar.rows.slice(0, 30).map((r, i) => ({
  slug: r[0], name: r[1], rankNew: i + 1, rankOld: oldRank[r[0]],
  rankTvl: tvlRank[r[0]], valueIf: r[18], share: r[17],
  implied: r[6], low: r[7], high: r[8],
  shareQ25: r[21], shareQ75: r[22],
  valueIfOld: oldBySlug[r[0]][6]
}));
let moved10 = 0;
for (const r of newRadar.rows) {
  const nr = newRadar.rows.indexOf(r) + 1;
  if (Math.abs(nr - oldRank[r[0]]) > 10) moved10++;
}
const newRanks = newRadar.rows.map((_, i) => i + 1);
const ranksTvl = newRadar.rows.map((r) => tvlRank[r[0]]);
const ranksOld = newRadar.rows.map((r) => oldRank[r[0]]);
const spTvl = spearman(newRanks, ranksTvl);
const spOld = spearman(newRanks, ranksOld);

// Farm-plan diff: which rows' steps changed, and why (capital tier only).
function tier(rank) { return rank <= 20 ? '$500–$2,000' : rank <= 60 ? '$200–$500' : rank <= 120 ? '$100–$300' : '$50–$150'; }
const oldSteps = {};
oldBoard.rows.forEach((r) => { oldSteps[r.slug] = r.farm_steps; });
const farmChanged = [];
for (const r of newBoard.rows) {
  const old = oldSteps[r.slug];
  const changed = [];
  for (let k = 0; k < 8; k++) if (old[k] !== r.farm_steps[k]) changed.push(k + 1);
  if (changed.length) {
    farmChanged.push({
      slug: r.slug, name: r.name, rankOld: oldRank[r.slug], rankNew: r.rank,
      tierOld: tier(oldRank[r.slug]), tierNew: tier(r.rank),
      stepsChanged: changed
    });
  }
}

const out = {
  top30, moved10, moved10of: 178,
  spearmanNewVsTvl: spTvl, spearmanNewVsOld: spOld,
  farmChanged, farmChangedCount: farmChanged.length
};
writeFileSync(DEST, JSON.stringify(out, null, 2) + '\n');
console.log('top 30 (new rank | name | value-if | share | implied | range | old rank):');
for (const t of top30) {
  console.log(`  ${String(t.rankNew).padStart(2)} ${t.name} | $${t.valueIf.toLocaleString('en-US')} | ${(t.share * 100).toFixed(1)}% | $${t.implied.toLocaleString('en-US')} | $${t.low.toLocaleString('en-US')}–$${t.high.toLocaleString('en-US')} | old #${t.rankOld}`);
}
console.log(`\nmoved >10 places: ${moved10} of 178`);
console.log(`Spearman(new rank, TVL rank): ${spTvl.toFixed(4)}`);
console.log(`Spearman(new rank, old rank): ${spOld.toFixed(4)}`);
console.log(`\nfarm plans changed: ${farmChanged.length} rows (capital tier follows rank):`);
for (const f of farmChanged) {
  console.log(`  ${f.slug}: rank ${f.rankOld} -> ${f.rankNew}, tier ${f.tierOld} -> ${f.tierNew}, steps changed: ${f.stepsChanged.join(',')}`);
}
console.log('\nwrote ' + DEST);
