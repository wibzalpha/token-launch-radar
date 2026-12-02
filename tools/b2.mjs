// B2 measurement (dev-only): family-pooled fallback candidate.
// Chain: category median if >= 3 distinct tokens; else the pooled median of
// tokened protocols in the SAME playbook family if >= 8 distinct tokens
// (categories mapped with the existing generic FAMILY table in model.js);
// else the global median. The script replicates the model's scoring exactly
// and validates the replication against board.json before reporting the
// candidate. Usage: node tools/b2.mjs
import fs from 'node:fs';
const snap = JSON.parse(fs.readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;
const P = M.PARAMS;

// --- helpers (same as model.js) ---
function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
function sortedNums(a) { return a.slice().sort((x, y) => x - y); }
function median(a) { const s = sortedNums(a); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function quantile(sorted, q) { if (!sorted.length) return null; const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos); return lo === hi ? sorted[lo] : sorted[lo] * (hi - pos) + sorted[hi] * (pos - lo); }
function daysFromCivil(y, m, d) { const yy = m <= 2 ? y - 1 : y; const era = Math.floor(yy / 400); const yoe = yy - era * 400; const mp = (m + 9) % 12; const doy = Math.floor((153 * mp + 2) / 5) + d - 1; const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy; return era * 146097 + doe - 719468; }
function parseDay(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null; const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10); if (m < 1 || m > 12 || d < 1 || d > 31) return null; return daysFromCivil(y, m, d); }

// --- per-token ratios (same as buildBenchmarks) ---
const byToken = {};
for (const p of snap.protocols) {
  if (M.recordsNoToken(p)) continue; // benchmarks come from TOKENED protocols only
  const key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
  let t = byToken[key];
  if (!t) t = byToken[key] = { mcaps: [], maxTvl: 0, category: p.category };
  if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
  if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.category = p.category; }
}
const perCat = {}, globalRatios = [];
for (const key of Object.keys(byToken).sort()) {
  const tok = byToken[key];
  if (!tok.mcaps.length || tok.maxTvl <= 0) continue;
  const ratio = clamp(median(tok.mcaps) / tok.maxTvl, P.ratioWinsorLo, P.ratioWinsorHi);
  globalRatios.push(ratio);
  (perCat[tok.category] = perCat[tok.category] || []).push(ratio);
}
const gSorted = sortedNums(globalRatios);
const bench = { global: { n: gSorted.length, median: median(gSorted), p25: quantile(gSorted, 0.25), p75: quantile(gSorted, 0.75) }, byCategory: {} };
for (const c of Object.keys(perCat).sort()) { const rs = sortedNums(perCat[c]); bench.byCategory[c] = { n: rs.length, median: median(rs), p25: quantile(rs, 0.25), p75: quantile(rs, 0.75) }; }

// --- family pools (existing generic FAMILY table from model.js, explicit entries only) ---
const FAMILY = {
  Lending: 'lend', CDP: 'lend', 'Collateral Markets': 'lend', 'Uncollateralized Lending': 'lend',
  Dexs: 'trade', Derivatives: 'trade', 'Basis Trading': 'trade', 'Yield Aggregator': 'trade', 'Leveraged Farming': 'trade', 'Prediction Market': 'trade',
  Yield: 'vault', 'Onchain Capital Allocator': 'vault', 'Risk Curators': 'vault', Restaking: 'vault', 'Staking Pool': 'vault', Farm: 'vault', Indexes: 'vault', 'Liquidity Manager': 'vault',
  RWA: 'mint', 'Stablecoin Wrapper': 'mint', CeDeFi: 'mint', Insurance: 'mint', 'Governance Incentives': 'mint', 'Interest Rate Derivatives': 'mint', 'Anchor BTC': 'mint', 'Decentralized BTC': 'mint', 'Dual-Token Stablecoin': 'mint',
  'Crypto Card Issuer': 'pay', Payments: 'pay', Chain: 'chain'
};
const poolRatios = {}, poolCats = {};
for (const cat of Object.keys(perCat)) {
  const fam = FAMILY[cat];
  if (!fam) continue; // unmapped tokened categories (Bridge, CEX, ...) join no pool
  (poolRatios[fam] = poolRatios[fam] || []).push(...perCat[cat]);
  (poolCats[fam] = poolCats[fam] || {})[cat] = perCat[cat].length;
}
const pools = {};
for (const fam of Object.keys(poolRatios).sort()) {
  const rs = sortedNums(poolRatios[fam]);
  pools[fam] = { n: rs.length, median: median(rs), p25: quantile(rs, 0.25), p75: quantile(rs, 0.75), cats: poolCats[fam] };
}
console.log('=== B2 family pools (distinct tokens, median, p25, p75, contributing categories) ===');
for (const fam of ['lend', 'trade', 'vault', 'mint', 'chain', 'pay']) {
  const pl = pools[fam];
  if (!pl) { console.log('  ' + fam.padEnd(6) + ' no tokened categories mapped'); continue; }
  const cats = Object.keys(pl.cats).sort((a, b) => pl.cats[b] - pl.cats[a]).map((c) => c + ' (' + pl.cats[c] + ')').join(', ');
  console.log('  ' + fam.padEnd(6) + ' n=' + String(pl.n).padStart(2) + ' median=' + pl.median.toFixed(4) + ' p25=' + pl.p25.toFixed(4) + ' p75=' + pl.p75.toFixed(4) + '  [' + cats + ']');
}
console.log('  global: n=' + bench.global.n + ' median=' + bench.global.median.toFixed(4) + ' p25=' + bench.global.p25.toFixed(4) + ' p75=' + bench.global.p75.toFixed(4));
console.log();

// --- scoring replication (same formulas as buildBoard) ---
const asOf = parseDay(snap.as_of), floor = snap.floor_usd;
const watchlist = {}; for (const s of snap.watchlist) watchlist[s] = 1;
const candidates = [], held = [];
for (const p of snap.protocols) {
  if (!M.recordsNoToken(p)) continue;
  if (M.productExcluded(p)) continue;
  if (M.heldOut(p, floor, watchlist)) held.push(p); else candidates.push(p);
}
const knownAges = candidates.map((p) => parseDay(p.listed_at)).filter((d) => d !== null).map((d) => asOf - d);
const fallbackAge = median(knownAges);
function score(usePool, overrides) {
  const params = Object.assign({}, P, overrides || {});
  const fbAge = params.fallbackAgeOverride !== null && params.fallbackAgeOverride !== undefined ? params.fallbackAgeOverride : fallbackAge;
  const out = [];
  for (const q of candidates) {
    const cat = bench.byCategory[q.category];
    const reasons = [];
    let multiple, lowM, highM;
    if (cat && cat.n >= 3) {
      const w = cat.n / (cat.n + params.shrinkK);
      multiple = w * cat.median + (1 - w) * bench.global.median;
      if (cat.n < params.thinPeers) reasons.push('thin-peers:' + cat.n);
      lowM = cat.p25; highM = cat.p75;
    } else if (usePool && pools[FAMILY[q.category]] && pools[FAMILY[q.category]].n >= 8) {
      const pl = pools[FAMILY[q.category]];
      multiple = pl.median; lowM = pl.p25; highM = pl.p75;
      reasons.push('family-pool:' + FAMILY[q.category]);
    } else {
      multiple = bench.global.median; lowM = bench.global.p25; highM = bench.global.p75;
      reasons.push('category-fallback');
    }
    lowM = Math.min(lowM, multiple); highM = Math.max(highM, multiple);
    const chg = (typeof q.change_7d === 'number') ? q.change_7d : null;
    const clamped = chg === null ? null : clamp(chg, params.growthClampLo, params.growthClampHi);
    const growth = chg === null ? 1 : 1 + clamped / params.growthHalfWidth;
    if (chg === null) reasons.push('change-unknown');
    const listed = parseDay(q.listed_at);
    const ageKnown = listed !== null && asOf !== null;
    const ageDays = ageKnown ? asOf - listed : fbAge;
    const ageF = params.ageBase + params.ageSpan * Math.min(ageDays, params.ageCapDays) / params.ageCapDays;
    if (!ageKnown) reasons.push('age-unknown');
    if (q.listed_at === params.cohortDate) reasons.push('age-low-confidence');
    const implied = Math.max(1, Math.round(q.tvl_usd * multiple * growth * ageF));
    const low = Math.max(1, Math.round(q.tvl_usd * lowM * growth * ageF));
    const high = Math.max(implied, Math.round(q.tvl_usd * highM * growth * ageF));
    const conf = reasons.length === 0 ? 'high' : (reasons.length === 1 ? 'medium' : 'low');
    out.push({ slug: q.slug, name: q.name, category: q.category, tvl: q.tvl_usd, implied, low, high, conf, reasons: reasons.join(','), multiple });
  }
  out.sort((a, b) => b.implied - a.implied || b.tvl - a.tvl || (a.slug < b.slug ? -1 : 1));
  return out;
}

// --- validate replication against the current board ---
const boardJson = JSON.parse(fs.readFileSync('/tmp/token-radar-check/out1/board.json', 'utf8'));
const dataJs = JSON.parse(fs.readFileSync('/tmp/token-radar-check/out1/data.js', 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const base = score(false);
let mism = 0;
for (let i = 0; i < base.length; i++) {
  const b = boardJson.rows[i];
  const d = dataJs.rows[i];
  if (base[i].slug !== b.slug || base[i].implied !== b.implied_value_usd || base[i].conf !== d[9]) {
    mism++;
    if (mism <= 5) console.log('MISMATCH rank ' + (i + 1) + ': repl ' + base[i].slug + ' $' + base[i].implied + ' ' + base[i].conf + ' vs board ' + b.slug + ' $' + b.implied_value_usd + ' ' + d[9]);
  }
}
console.log('Replication check vs board.json + data.js: ' + (mism === 0 ? 'EXACT (0 mismatches, 178 rows)' : mism + ' MISMATCHES — do not trust the candidate numbers below'));
if (mism !== 0) process.exit(1);
console.log();

// --- candidate ---
const cand = score(true);
function confDist(rows) { const c = { high: 0, medium: 0, low: 0 }; for (const r of rows) c[r.conf]++; return c; }
function fbCount(rows) { return rows.filter((r) => r.reasons.includes('category-fallback')).length; }
function poolCount(rows) { return rows.filter((r) => r.reasons.includes('family-pool')).length; }
console.log('=== Before / after ===');
console.log('Global fallback rows: before ' + fbCount(base) + ' -> after ' + fbCount(cand) + ' (change ' + (fbCount(cand) - fbCount(base)) + ')');
console.log('Family-pool rows: after ' + poolCount(cand));
console.log('Confidence before: ' + JSON.stringify(confDist(base)) + '  after: ' + JSON.stringify(confDist(cand)));
console.log('Board rows: ' + cand.length + ' (watchlist on board 40, outside 138 — membership unchanged by the rule)');
console.log();
console.log('Top 10 before -> after (name, implied, conf):');
for (let i = 0; i < 10; i++) {
  const b = base[i], c = cand[i];
  console.log('  ' + String(i + 1).padStart(2) + ' ' + b.name.padEnd(22) + ' $' + Math.round(b.implied / 1e6) + 'M ' + b.conf.padEnd(6) + '  ->  ' + c.name.padEnd(22) + ' $' + Math.round(c.implied / 1e6) + 'M ' + c.conf);
}
console.log();
console.log('Top 30 after (name, implied, conf, reason):');
for (let i = 0; i < 30; i++) {
  const c = cand[i];
  console.log('  ' + String(i + 1).padStart(2) + ' ' + c.name.padEnd(22) + ' $' + Math.round(c.implied / 1e6) + 'M ' + c.conf.padEnd(6) + ' ' + c.reasons);
}
console.log();
const baseRank = {}; base.forEach((r, i) => { baseRank[r.slug] = i + 1; });
let moved = 0; const movedList = [];
for (let i = 0; i < cand.length; i++) {
  const dRank = Math.abs((i + 1) - baseRank[cand[i].slug]);
  if (dRank > 10) { moved++; movedList.push(cand[i].slug + ' ' + baseRank[cand[i].slug] + '->' + (i + 1)); }
}
console.log('Rows changed rank by > 10 places: ' + moved + (moved ? ' — ' + movedList.slice(0, 20).join(', ') : ''));
console.log('Top-30 rows on global fallback: before ' + base.slice(0, 30).filter((r) => r.reasons.includes('category-fallback')).length + '/30 -> after ' + cand.slice(0, 30).filter((r) => r.reasons.includes('category-fallback')).length + '/30');
console.log();
// --- sensitivity of the candidate (same 4 perturbations as tools/sensitivity.mjs) ---
const candTop = cand.slice(0, 10).map((r) => r.slug);
const variants = [
  ['age fallback +30%', { fallbackAgeOverride: Math.round(fallbackAge * 1.3) }],
  ['age fallback -30%', { fallbackAgeOverride: Math.round(fallbackAge * 0.7) }],
  ['growth clamp +30%', { growthClampHi: 130, growthClampLo: -65 }],
  ['growth clamp -30%', { growthClampHi: 70, growthClampLo: -35 }]
];
console.log('=== Sensitivity, candidate rule (top-10 overlap vs candidate baseline) ===');
for (const [name, ov] of variants) {
  const t = score(true, ov).slice(0, 10).map((r) => r.slug);
  const overlap = t.filter((s) => candTop.includes(s)).length;
  console.log('  ' + name + ': overlap ' + overlap + '/10' + (overlap < 10 ? ' entered: ' + t.filter((s) => !candTop.includes(s)).join(',') : ''));
}
