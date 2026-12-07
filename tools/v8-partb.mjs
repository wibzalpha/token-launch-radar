// tools/v8-partb.mjs — V8 Part B audit (pre-registered in tools/prereg-v8.md).
// Population change vs V2-A: the token comparables now pass the SAME product
// screen the board candidates pass. Candidates M1-M6 as in v2-audit.mjs,
// plus a placebo MP (permuted growth, mulberry32 seed 20261207).
// Metrics: RMSE of log10 cap AND median multiplicative miss, in BOTH
// LOO and walk-forward. A term is kept only if it lowers BOTH metrics in
// BOTH tests. Share model S0-S5 as in v2b-share.mjs, Brier + AUC, both folds.
// No randomness except the seeded generators named in the prereg; no clock.
import { readFileSync, writeFileSync } from 'node:fs';

const SNAP = '/home/hatch/workspace/makefun-kit-123/input/snapshot.json';
const OUT = '/home/hatch/workspace/proyek/token-radar-01/v8-partb.json';
const COHORT = '2025-05-20';

function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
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
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function ols(X, y) {
  const n = X.length, p = X[0].length;
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  const XtY = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < p; a++) {
      XtY[a] += X[i][a] * y[i];
      for (let b = 0; b < p; b++) XtX[a][b] += X[i][a] * X[i][b];
    }
  }
  const A = XtX.map((row, i) => row.concat([XtY[i]]));
  for (let c = 0; c < p; c++) {
    let piv = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    const tmp = A[c]; A[c] = A[piv]; A[piv] = tmp;
    const d = A[c][c];
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k];
    }
  }
  const beta = A.map((row, i) => row[p] / A[i][i]);
  let rss = 0;
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (let a = 0; a < p; a++) pred += X[i][a] * beta[a];
    rss += (y[i] - pred) * (y[i] - pred);
  }
  return { beta, rss, n, p };
}
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => row.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    const tmp = M[c]; M[c] = M[piv]; M[piv] = tmp;
    const d = M[c][c];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}
function sigmoid(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }

// ---- Product screen (same rule as model.js / v2b-share.mjs) ----
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const WORD_RE = /\b(wrapped|staked|staking)\b/i;
const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
function prodExcl(p) {
  if (EXCLUDED_CATEGORIES.has(p.category)) return 'category';
  if (WORD_RE.test(p.name)) return 'word';
  for (const pre of EXCHANGE_PREFIXES) if (p.name.indexOf(pre) === 0) return 'exchange';
  if (VERSION_RE.test(p.name)) return 'version';
  return null;
}

const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
const asOf = parseDay(snap.as_of);
const protocols = snap.protocols;
const watch = new Set(snap.watchlist);

// ================= VALUE MODEL =================
// ---- Screened token table ----
const byToken = new Map();
for (const p of protocols) {
  if (p.gecko_id === null && p.symbol === null) continue;
  const key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
  let t = byToken.get(key);
  if (!t) { t = { mcaps: [], maxTvl: 0, row: null }; byToken.set(key, t); }
  if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
  if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.row = p; }
}
const tokensAll = [];
for (const [key, t] of [...byToken.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
  if (!t.mcaps.length || t.maxTvl <= 0 || !t.row) continue;
  const r = t.row;
  const listed = parseDay(r.listed_at);
  tokensAll.push({
    key, name: r.name, slug: r.slug, category: r.category,
    mcap: median(t.mcaps), tvl: t.maxTvl,
    chg: typeof r.change_7d === 'number' ? r.change_7d : null,
    listed: r.listed_at, ageDays: listed !== null && asOf !== null ? asOf - listed : null,
    nchains: (r.chains || []).length
  });
}
const exclByReason = { category: 0, word: 0, exchange: 0, version: 0 };
const tokens = [];
for (const t of tokensAll) {
  const why = prodExcl({ name: t.name, category: t.category });
  if (why) { exclByReason[why]++; continue; }
  tokens.push(t);
}
const n = tokens.length;
console.log('VALUE population: tokened with valid mcap (unscreened):', tokensAll.length);
console.log('  screened out by product screen:', JSON.stringify(exclByReason), '-> screened n =', n);
console.log('  with listed_at:', tokens.filter((t) => t.ageDays !== null).length,
  '| with change_7d:', tokens.filter((t) => t.chg !== null).length,
  '| with >1 chain:', tokens.filter((t) => t.nchains > 1).length);
const catN = {};
for (const t of tokens) catN[t.category] = (catN[t.category] || 0) + 1;
console.log('  thin categories (n<5):', Object.keys(catN).sort().filter((c) => catN[c] < 5).map((c) => c + ':' + catN[c]).join(', '));

// ---- Placebo growth: permuted growth column, mulberry32 seed 20261207 ----
{
  const vals = tokens.map((t) => (t.chg === null ? 0 : clamp(t.chg, -50, 100) / 100));
  const r = rng(20261207);
  for (let i = vals.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const tmp = vals[i]; vals[i] = vals[j]; vals[j] = tmp;
  }
  tokens.forEach((t, i) => { t.placebo = vals[i]; });
}

// ---- Full-fit M2 on screened tokens (current model, refit) ----
{
  const xs = tokens.map((t) => Math.log(t.tvl / 1e8));
  const ys = tokens.map((t) => Math.log(t.mcap));
  const fit = ols(xs.map((x) => [1, x]), ys);
  const ybar = ys.reduce((s, v) => s + v, 0) / n;
  let tss = 0;
  for (const y of ys) tss += (y - ybar) * (y - ybar);
  const r2 = 1 - fit.rss / tss;
  const s2 = fit.rss / (n - 2);
  const xbar = xs.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  for (const x of xs) sxx += (x - xbar) * (x - xbar);
  console.log('\nM2 refit on screened tokens: n =', n, ' a =', fit.beta[0].toFixed(4),
    ' (SE', Math.sqrt(s2 * (1 / n + (xbar * xbar) / sxx)).toFixed(4) + ')',
    ' b =', fit.beta[1].toFixed(4), ' (SE', Math.sqrt(s2 / sxx).toFixed(4) + ')',
    ' R2 =', r2.toFixed(4), ' residSD =', Math.sqrt(s2).toFixed(4));
}

// ---- Model predictors (same structure as v2-audit.mjs) ----
function benchmarks(train) {
  const byCat = {};
  const global = [];
  for (const t of train) {
    const ratio = clamp(t.mcap / t.tvl, 0.001, 5.0);
    global.push(ratio);
    (byCat[t.category] = byCat[t.category] || []).push(ratio);
  }
  const g = sortedNums(global);
  const out = { globalMedian: median(g), byCat: {} };
  for (const c of Object.keys(byCat).sort()) {
    const rs = sortedNums(byCat[c]);
    out.byCat[c] = { n: rs.length, median: median(rs) };
  }
  return out;
}
function fallbackAge(train) {
  const ages = train.filter((t) => t.ageDays !== null).map((t) => t.ageDays);
  const m = median(ages);
  return m === null ? 365 : m;
}
function predictM0(train, t) {
  const bench = benchmarks(train);
  const cat = bench.byCat[t.category];
  let multiple;
  if (cat && cat.n >= 3) {
    const w = cat.n / (cat.n + 5);
    multiple = w * cat.median + (1 - w) * bench.globalMedian;
  } else multiple = bench.globalMedian;
  const growth = t.chg === null ? 1 : 1 + clamp(t.chg, -50, 100) / 200;
  const age = t.ageDays !== null ? t.ageDays : fallbackAge(train);
  const ageF = 0.8 + 0.4 * Math.min(age, 1095) / 1095;
  return t.tvl * multiple * growth * ageF;
}
function predictM1(train, t) { return t.tvl * benchmarks(train).globalMedian; }
function fitPooled(train, extraFns) {
  const X = train.map((t) => [1, Math.log(t.tvl / 1e8), ...extraFns.map((f) => f(t))]);
  const y = train.map((t) => Math.log(t.mcap));
  const fit = ols(X, y);
  const residByCat = {};
  for (let i = 0; i < train.length; i++) {
    let pred = 0;
    for (let a = 0; a < fit.beta.length; a++) pred += X[i][a] * fit.beta[a];
    const r = y[i] - pred;
    const c = train[i].category;
    (residByCat[c] = residByCat[c] || []).push(r);
  }
  const catEffect = {};
  for (const c of Object.keys(residByCat)) {
    const rs = residByCat[c];
    const w = rs.length / (rs.length + 5);
    catEffect[c] = w * (rs.reduce((s, v) => s + v, 0) / rs.length);
  }
  return {
    predict(t) {
      const x = [1, Math.log(t.tvl / 1e8), ...extraFns.map((f) => f(t))];
      let lp = 0;
      for (let a = 0; a < fit.beta.length; a++) lp += x[a] * fit.beta[a];
      lp += catEffect[t.category] || 0;
      return Math.exp(lp);
    },
    beta: fit.beta
  };
}
const growthX = (t) => (t.chg === null ? 0 : clamp(t.chg, -50, 100) / 100);
const placeboX = (t) => t.placebo;
function yearsX(train) {
  const fb = fallbackAge(train);
  return (t) => Math.min(t.ageDays !== null ? t.ageDays : fb, 1095) / 1095;
}
const chainsX = (t) => Math.log(Math.max(1, t.nchains));
const MODELS = {
  M0: (train, t) => predictM0(train, t),
  M1: (train, t) => predictM1(train, t),
  M2: (train, t) => {
    const X = train.map((u) => [1, Math.log(u.tvl / 1e8)]);
    const y = train.map((u) => Math.log(u.mcap));
    const fit = ols(X, y);
    return Math.exp(fit.beta[0] + fit.beta[1] * Math.log(t.tvl / 1e8));
  },
  M3: (train, t) => fitPooled(train, []).predict(t),
  M4: (train, t) => fitPooled(train, [growthX]).predict(t),
  M5: (train, t) => fitPooled(train, [growthX, yearsX(train)]).predict(t),
  M6: (train, t) => fitPooled(train, [growthX, yearsX(train), chainsX]).predict(t),
  MP: (train, t) => fitPooled(train, [placeboX]).predict(t)
};
function multErr(pred, actual) { return Math.max(pred / actual, actual / pred); }
function metrics(preds, actuals) {
  const errs = preds.map((p, i) => multErr(p, actuals[i]));
  let ss = 0;
  for (let i = 0; i < preds.length; i++) {
    const d = Math.log10(preds[i]) - Math.log10(actuals[i]);
    ss += d * d;
  }
  return { medMiss: median(errs), rmseLog10: Math.sqrt(ss / preds.length) };
}

// ---- LOO ----
const looRes = {};
for (const name of Object.keys(MODELS)) {
  const preds = [], acts = [];
  for (let i = 0; i < tokens.length; i++) {
    const train = tokens.filter((_, j) => j !== i);
    preds.push(MODELS[name](train, tokens[i]));
    acts.push(tokens[i].mcap);
  }
  looRes[name] = metrics(preds, acts);
}
// ---- Walk-forward ----
const testable = tokens.filter((t) => t.ageDays !== null)
  .sort((a, b) => b.ageDays - a.ageDays || (a.slug < b.slug ? -1 : 1));
const half = Math.floor(testable.length / 2);
const wfTrain = testable.slice(0, half);
const wfTest = testable.slice(half);
const wfRes = {};
for (const name of Object.keys(MODELS)) {
  const preds = wfTest.map((t) => MODELS[name](wfTrain, t));
  wfRes[name] = metrics(preds, wfTest.map((t) => t.mcap));
}
console.log('\nWalk-forward: testable', testable.length, '| train', wfTrain.length, '| test', wfTest.length);
console.log('\nValue candidates (screened population, n=' + n + '):');
console.log('  model | LOO medMiss | LOO RMSE log10 | WF medMiss | WF RMSE log10');
for (const name of ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'MP']) {
  console.log('  ', name, '|', looRes[name].medMiss.toFixed(4), '|', looRes[name].rmseLog10.toFixed(4),
    '|', wfRes[name].medMiss.toFixed(4), '|', wfRes[name].rmseLog10.toFixed(4));
}

// ---- Placebo check (pre-registered warning) ----
const placeboBetter =
  looRes.MP.medMiss < looRes.M2.medMiss && looRes.MP.rmseLog10 < looRes.M2.rmseLog10 &&
  wfRes.MP.medMiss < wfRes.M2.medMiss && wfRes.MP.rmseLog10 < wfRes.M2.rmseLog10;
console.log('\nPlacebo MP vs M2: improves both metrics in both tests?', placeboBetter ? 'YES — WARNING' : 'no');
if (placeboBetter) console.log('  WARNING: growth term M4 is REJECTED even if it nominally passes (prereg rule).');

// ---- Keep/drop chain ----
function beatsAll(cur, prev, loo, wf) {
  return loo[cur].medMiss < loo[prev].medMiss && loo[cur].rmseLog10 < loo[prev].rmseLog10 &&
    wf[cur].medMiss < wf[prev].medMiss && wf[cur].rmseLog10 < wf[prev].rmseLog10;
}
console.log('\nKeep/drop (kept only if BOTH metrics lower in BOTH tests vs last kept):');
const chain = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
const termName = { M2: 'size curve', M3: 'category effect', M4: '7-day growth', M5: 'years listed', M6: 'chain count' };
let winner = 'M1';
const decisions = {};
for (let i = 1; i < chain.length; i++) {
  const prev = chain[i - 1], cur = chain[i];
  let kept = beatsAll(cur, prev, looRes, wfRes);
  let why = '';
  if (cur === 'M4' && placeboBetter) { kept = false; why = ' (placebo warning: growth rejected)'; }
  decisions[cur] = kept ? 'KEEP' : 'DROP';
  console.log('  ', cur, '(' + termName[cur] + ') vs', prev, '=>', decisions[cur] + why);
  if (kept) winner = cur; else break;
}
console.log('Value winner:', winner);
console.log('M0 (old model form) for comparison: LOO x', looRes.M0.medMiss.toFixed(4), ' WF x', wfRes.M0.medMiss.toFixed(4));
// Full-fit coefficients of M4/M5/M6 on all screened tokens (diagnostic).
function fullFit(extraFns, label) {
  const X = tokens.map((t) => [1, Math.log(t.tvl / 1e8), ...extraFns.map((f) => f(t))]);
  const y = tokens.map((t) => Math.log(t.mcap));
  const fit = ols(X, y);
  console.log('  ', label, 'coefficients [intercept, lnTVL, ...]:', fit.beta.map((b) => b.toFixed(3)).join(', '));
}
fullFit([growthX], 'M4 full-data');
fullFit([growthX, yearsX(tokens)], 'M5 full-data');
fullFit([growthX, yearsX(tokens), chainsX], 'M6 full-data');
fullFit([placeboX], 'MP full-data (placebo)');

// ---- Range honesty for the winner ----
function looResiduals(modelName) {
  const res = [];
  for (let i = 0; i < tokens.length; i++) {
    const train = tokens.filter((_, j) => j !== i);
    const pred = MODELS[modelName](train, tokens[i]);
    res.push(Math.log(tokens[i].mcap / pred));
  }
  return res;
}
const wRes = looResiduals(winner);
const wSorted = sortedNums(wRes);
const q = {
  q05: quantile(wSorted, 0.05), q10: quantile(wSorted, 0.10), q25: quantile(wSorted, 0.25),
  q75: quantile(wSorted, 0.75), q90: quantile(wSorted, 0.90), q95: quantile(wSorted, 0.95)
};
function cov(resids, lo, hi) {
  let c = 0;
  for (const r of resids) if (r >= lo && r <= hi) c++;
  return c / resids.length;
}
const wfResid = [];
for (const t of wfTest) wfResid.push(Math.log(t.mcap / MODELS[winner](wfTrain, t)));
const wfCov50 = cov(wfResid, q.q25, q.q75);
const wfCov80 = cov(wfResid, q.q10, q.q90);
const wfCov90 = cov(wfResid, q.q05, q.q95);
console.log('\nRange honesty (' + winner + ' LOO residuals): q25', q.q25.toFixed(3), 'q75', q.q75.toFixed(3),
  '-> x' + Math.exp(q.q25).toFixed(3) + '–x' + Math.exp(q.q75).toFixed(3));
console.log('  WF coverage [q25,q75]:', (100 * wfCov50).toFixed(1) + '% (n=' + wfResid.length + ')',
  '| [q10,q90]:', (100 * wfCov80).toFixed(1) + '%', '| [q05,q95]:', (100 * wfCov90).toFixed(1) + '%');
let printRange = '50% [q25,q75]';
if (wfCov50 < 0.40 || wfCov50 > 0.60) {
  if (wfCov80 >= 0.70 && wfCov80 <= 0.90) printRange = '80% [q10,q90]';
  else if (wfCov90 >= 0.80 && wfCov90 <= 1.00) printRange = '90% [q05,q95]';
  else printRange = '80% [q10,q90] (still off; widest honest ladder step)';
}
console.log('  Printed range =', printRange);

// ================= SHARE MODEL =================
// ---- A1 population (unchanged from v2b-share.mjs) ----
const exclByReasonS = { category: 0, word: 0, exchange: 0, version: 0 };
const exclTokenedS = { category: 0, word: 0, exchange: 0, version: 0 };
const rows = [];
for (const p of snap.protocols) {
  const why = prodExcl(p);
  const y = (p.gecko_id !== null || p.symbol !== null) ? 1 : 0;
  if (why) { exclByReasonS[why]++; if (y) exclTokenedS[why]++; continue; }
  const listed = parseDay(p.listed_at);
  const ageDays = (listed !== null && asOf !== null && p.listed_at !== COHORT) ? asOf - listed : null;
  rows.push({
    slug: p.slug, name: p.name, category: p.category, y,
    tvl: p.tvl_usd, lnTvl: Math.log(p.tvl_usd / 1e8),
    chg: typeof p.change_7d === 'number' ? p.change_7d : null,
    growth: (typeof p.change_7d === 'number' ? clamp(p.change_7d, -50, 100) : 0) / 100,
    ageDays, listed: p.listed_at,
    nchains: Math.max(1, (p.chains || []).length),
    watch: watch.has(p.slug),
  });
}
rows.sort((a, b) => a.slug < b.slug ? -1 : 1);
const nPos = rows.filter((r) => r.y === 1).length;
console.log('\nSHARE population: used', rows.length, 'of', snap.protocols.length,
  '| tokened', nPos, '| excluded:', JSON.stringify(exclByReasonS));

function trainMedianYears(train) {
  const ages = train.filter((r) => r.ageDays !== null).map((r) => r.ageDays / 365.25);
  const m = median(ages);
  return m === null ? 1 : m;
}
function design(r, stage, medYears) {
  const years = r.ageDays !== null ? r.ageDays / 365.25 : medYears;
  const x = [1];
  if (stage >= 1) x.push(years);
  if (stage >= 2) x.push(r.lnTvl);
  if (stage >= 3) x.push(r.growth);
  if (stage >= 5) x.push(Math.log(r.nchains));
  return x;
}
function fitShare(train, stage) {
  const medYears = trainMedianYears(train);
  const X = train.map((r) => design(r, stage, medYears));
  const y = train.map((r) => r.y);
  const p = X[0].length;
  const LAMBDA = 1.0;
  let beta = new Array(p).fill(0);
  for (let it = 0; it < 25; it++) {
    const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
    const XtY = new Array(p).fill(0);
    for (let i = 0; i < X.length; i++) {
      let z = 0;
      for (let a = 0; a < p; a++) z += X[i][a] * beta[a];
      const pr = sigmoid(z);
      const w = Math.max(1e-6, Math.min(0.25, pr * (1 - pr)));
      const resid = y[i] - pr;
      for (let a = 0; a < p; a++) {
        XtY[a] += X[i][a] * resid;
        for (let b = 0; b < p; b++) XtX[a][b] += X[i][a] * X[i][b] * w;
      }
    }
    for (let a = 1; a < p; a++) { XtX[a][a] += LAMBDA; XtY[a] -= LAMBDA * beta[a]; }
    const step = solve(XtX.map((row) => row.slice()), XtY);
    for (let a = 0; a < p; a++) beta[a] += step[a];
  }
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  for (let i = 0; i < X.length; i++) {
    let z = 0;
    for (let a = 0; a < p; a++) z += X[i][a] * beta[a];
    const pr = sigmoid(z);
    const w = Math.max(1e-6, Math.min(0.25, pr * (1 - pr)));
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) XtX[a][b] += X[i][a] * X[i][b] * w;
  }
  for (let a = 1; a < p; a++) XtX[a][a] += LAMBDA;
  const se = [];
  for (let a = 0; a < p; a++) {
    const e = new Array(p).fill(0); e[a] = 1;
    const col = solve(XtX.map((row) => row.slice()), e);
    se.push(Math.sqrt(Math.max(0, col[a])));
  }
  let offsets = {};
  if (stage >= 4) {
    const byCat = {};
    for (let i = 0; i < train.length; i++) {
      let z = 0;
      for (let a = 0; a < p; a++) z += X[i][a] * beta[a];
      const pr = sigmoid(z);
      const c = train[i].category;
      (byCat[c] = byCat[c] || []).push([train[i].y - pr, pr * (1 - pr)]);
    }
    for (const c of Object.keys(byCat).sort()) {
      const rs = byCat[c];
      const meanRes = rs.reduce((s, v) => s + v[0], 0) / rs.length;
      const meanW = rs.reduce((s, v) => s + v[1], 0) / rs.length;
      const raw = meanW > 1e-9 ? meanRes / meanW : 0;
      const w = rs.length / (rs.length + 5);
      offsets[c] = clamp(w * raw, -2, 2);
    }
  }
  function predict(r) {
    const x = design(r, stage, medYears);
    let z = 0;
    for (let a = 0; a < p; a++) z += x[a] * beta[a];
    if (stage >= 4) z += offsets[r.category] || 0;
    return sigmoid(z);
  }
  return { beta, se, medYears, offsets, predict, stage };
}
function brier(preds, ys) {
  let s = 0;
  for (let i = 0; i < ys.length; i++) s += (preds[i] - ys[i]) * (preds[i] - ys[i]);
  return s / ys.length;
}
function logloss(preds, ys) {
  let s = 0;
  for (let i = 0; i < ys.length; i++) {
    const p = clamp(preds[i], 1e-15, 1 - 1e-15);
    s += ys[i] ? -Math.log(p) : -Math.log(1 - p);
  }
  return s / ys.length;
}
function auc(preds, ys) {
  // Mann-Whitney: P(p_pos > p_neg) + 0.5 * P(equal).
  const pos = [], neg = [];
  for (let i = 0; i < ys.length; i++) (ys[i] === 1 ? pos : neg).push(preds[i]);
  if (!pos.length || !neg.length) return null;
  let s = 0;
  for (const a of pos) for (const b of neg) s += a > b ? 1 : a === b ? 0.5 : 0;
  return s / (pos.length * neg.length);
}

// ---- 10-fold CV (seeded) ----
const shuffled = rows.slice();
{
  const r = rng(20261202);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = shuffled[i]; shuffled[i] = shuffled[j]; shuffled[j] = t;
  }
}
const FOLDS = 10;
const foldOf = new Map();
shuffled.forEach((row, i) => foldOf.set(row.slug, i % FOLDS));
const cv = {};
for (let stage = 0; stage <= 5; stage++) {
  const preds = new Map();
  for (let f = 0; f < FOLDS; f++) {
    const train = rows.filter((r) => foldOf.get(r.slug) !== f);
    const test = rows.filter((r) => foldOf.get(r.slug) === f);
    if (stage === 0) {
      const prev = train.filter((r) => r.y === 1).length / train.length;
      for (const r of test) preds.set(r.slug, prev);
    } else {
      const m = fitShare(train, stage);
      for (const r of test) preds.set(r.slug, m.predict(r));
    }
  }
  const ps = rows.map((r) => preds.get(r.slug));
  const ys = rows.map((r) => r.y);
  cv[stage] = { brier: brier(ps, ys), logloss: logloss(ps, ys), auc: auc(ps, ys) };
  console.log('  CV S' + stage + ': Brier ' + cv[stage].brier.toFixed(4) +
    ' AUC ' + cv[stage].auc.toFixed(4) + ' log-loss ' + cv[stage].logloss.toFixed(4));
}

// ---- Walk-forward ----
const dated = rows.filter((r) => r.listed !== null)
  .sort((a, b) => (a.listed < b.listed ? -1 : a.listed > b.listed ? 1 : (a.slug < b.slug ? -1 : 1)));
const halfS = Math.floor(dated.length / 2);
const wfTrainS = dated.slice(0, halfS), wfTestS = dated.slice(halfS);
console.log('  WF: testable', dated.length, '| train', wfTrainS.length, '| test', wfTestS.length);
const wfS = {};
for (let stage = 0; stage <= 5; stage++) {
  let ps;
  if (stage === 0) {
    const prev = wfTrainS.filter((r) => r.y === 1).length / wfTrainS.length;
    ps = wfTestS.map(() => prev);
  } else {
    const m = fitShare(wfTrainS, stage);
    ps = wfTestS.map((r) => m.predict(r));
  }
  const ys = wfTestS.map((r) => r.y);
  wfS[stage] = { brier: brier(ps, ys), logloss: logloss(ps, ys), auc: auc(ps, ys) };
  console.log('  WF S' + stage + ': Brier ' + wfS[stage].brier.toFixed(4) +
    ' AUC ' + wfS[stage].auc.toFixed(4) + ' log-loss ' + wfS[stage].logloss.toFixed(4));
}

// ---- Bootstrap sign stability ----
const STAGE_TERM = { 1: 'years', 2: 'lnTVL', 3: 'growth', 4: 'category', 5: 'chains' };
const full = {};
for (let stage = 1; stage <= 5; stage++) full[stage] = fitShare(rows, stage);
const boot = {};
for (let stage = 1; stage <= 5; stage++) {
  let same = 0;
  let refSign;
  if (stage === 4) {
    const offs = full[4].offsets;
    let biggest = null, biggestAbs = -1;
    for (const c of Object.keys(offs)) if (Math.abs(offs[c]) > biggestAbs) { biggestAbs = Math.abs(offs[c]); biggest = c; }
    refSign = Math.sign(offs[biggest]);
    for (let b = 0; b < 100; b++) {
      const r = rng(1000 + b);
      const sample = [];
      for (let i = 0; i < rows.length; i++) sample.push(rows[Math.floor(r() * rows.length)]);
      const m = fitShare(sample, 4);
      const o = m.offsets[biggest] || 0;
      if (Math.sign(o) === refSign && o !== 0) same++;
    }
    console.log('  bootstrap S4 (category): largest offset is ' + biggest + ' (' + offs[biggest].toFixed(3) +
      '); same sign in ' + same + '/100 refits');
  } else {
    const idx = stage === 1 ? 1 : stage === 2 ? 2 : stage === 3 ? 3 : 4;
    refSign = Math.sign(full[stage].beta[idx]);
    for (let b = 0; b < 100; b++) {
      const r = rng(1000 + b);
      const sample = [];
      for (let i = 0; i < rows.length; i++) sample.push(rows[Math.floor(r() * rows.length)]);
      const m = fitShare(sample, stage);
      if (Math.sign(m.beta[idx]) === refSign && m.beta[idx] !== 0) same++;
    }
    console.log('  bootstrap S' + stage + ' (' + STAGE_TERM[stage] + '): full-fit coef ' +
      full[stage].beta[idx].toFixed(3) + ' (SE ' + full[stage].se[idx].toFixed(3) + '); same sign in ' + same + '/100 refits');
  }
  boot[stage] = { same, refSign };
}

// ---- Keep/drop chain (share) ----
console.log('\nShare keep/drop (Brier lower in BOTH tests AND sign >=90/100 AND AUC not worse):');
const names = { 0: 'S0 base rate', 1: 'S1 + years', 2: 'S2 + lnTVL', 3: 'S3 + growth', 4: 'S4 + category', 5: 'S5 + chains' };
let winnerS = 0;
const decisionsS = { 0: 'KEEP (baseline)' };
for (let stage = 1; stage <= 5; stage++) {
  const prev = winnerS;
  const cvBetter = cv[stage].brier < cv[prev].brier;
  const wfBetter = wfS[stage].brier < wfS[prev].brier;
  const aucOk = cv[stage].auc >= cv[prev].auc && wfS[stage].auc >= wfS[prev].auc;
  const stable = boot[stage].same >= 90;
  const kept = cvBetter && wfBetter && stable && aucOk;
  decisionsS[stage] = kept ? 'KEEP' : 'DROP';
  console.log('  ' + names[stage] + ' vs ' + names[prev] + ': CV Brier ' + cv[stage].brier.toFixed(4) +
    ' vs ' + cv[prev].brier.toFixed(4) + (cvBetter ? ' better' : ' NOT better') +
    ' | WF Brier ' + wfS[stage].brier.toFixed(4) + ' vs ' + wfS[prev].brier.toFixed(4) + (wfBetter ? ' better' : ' NOT better') +
    ' | AUC CV ' + cv[stage].auc.toFixed(4) + ' vs ' + cv[prev].auc.toFixed(4) +
    ', WF ' + wfS[stage].auc.toFixed(4) + ' vs ' + wfS[prev].auc.toFixed(4) + (aucOk ? '' : ' (AUC WORSE)') +
    ' | sign ' + boot[stage].same + '/100' + (stable ? '' : ' (unstable)') + ' => ' + decisionsS[stage]);
  if (kept) winnerS = stage; else break;
}
console.log('Share winner: S' + winnerS + ' (' + names[winnerS] + ')');
const winS = winnerS === 0 ? null : full[winnerS];
if (winS) {
  const labels = ['intercept', 'years', 'lnTVL', 'growth', 'lnChains'].slice(0, winS.beta.length);
  console.log('\nWinner S' + winnerS + ' full-fit coefficients (n=' + rows.length + ', median years ' + winS.medYears.toFixed(2) + '):');
  winS.beta.forEach((b, i) => console.log('  ' + labels[i] + ': ' + b.toFixed(4) + ' (SE ' + winS.se[i].toFixed(4) + ')'));
  if (winnerS >= 4) {
    const offs = Object.keys(winS.offsets).sort((a, b) => winS.offsets[b] - winS.offsets[a]);
    console.log('  category offsets: ' + offs.map((c) => c + ':' + winS.offsets[c].toFixed(2)).join(', '));
  }
}

// ---- A5: LOO product residuals on SCREENED tokens ----
let looProd = null;
let shareIqr = null;
if (winnerS > 0) {
  function fitSize(ts) {
    const nn = ts.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const t of ts) {
      const x = Math.log(t.tvl / 1e8), y = Math.log(t.mcap);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    const b = (nn * sxy - sx * sy) / (nn * sxx - sx * sx);
    return { a: (sy - b * sx) / nn, b };
  }
  const shareRowBySlug = new Map(rows.map((r) => [r.slug, r]));
  const res = [];
  for (let i = 0; i < tokens.length; i++) {
    const rest = tokens.filter((_, j) => j !== i);
    const fit = fitSize(rest);
    const t = tokens[i];
    const valueIf = Math.exp(fit.a + fit.b * Math.log(t.tvl / 1e8));
    const sr = shareRowBySlug.get(t.slug);
    let share = null;
    if (sr) {
      const trainRows = rows.filter((r) => r.slug !== t.slug);
      const m = fitShare(trainRows, winnerS);
      share = m.predict(sr);
    }
    if (share === null) continue;
    const prod = Math.max(1, valueIf * share);
    res.push({ slug: t.slug, actual: t.mcap, pred: prod, resid: Math.log(t.mcap / prod), share });
  }
  const rs = sortedNums(res.map((r) => r.resid));
  const qq = { q25: quantile(rs, 0.25), q75: quantile(rs, 0.75), q10: quantile(rs, 0.10), q90: quantile(rs, 0.90) };
  const covQ = (lo, hi) => res.filter((r) => r.resid >= lo && r.resid <= hi).length / res.length;
  console.log('\nA5 LOO product residuals (screened tokens, n=' + res.length + '):');
  console.log('  quantiles: q25 ' + qq.q25.toFixed(3) + ' q75 ' + qq.q75.toFixed(3) +
    ' q10 ' + qq.q10.toFixed(3) + ' q90 ' + qq.q90.toFixed(3));
  console.log('  LOO coverage [q25,q75]: ' + (100 * covQ(qq.q25, qq.q75)).toFixed(1) + '%');
  console.log('  LOO coverage [q10,q90]: ' + (100 * covQ(qq.q10, qq.q90)).toFixed(1) + '%');
  console.log('  product range factors: low x' + Math.exp(qq.q25).toFixed(3) + ' high x' + Math.exp(qq.q75).toFixed(3) +
    ' (span x' + Math.exp(qq.q75 - qq.q25).toFixed(1) + ')');
  const wfResP = [];
  {
    const testSlugs = new Set(wfTestS.map((r) => r.slug));
    const fit = fitSize(tokens.filter((t) => !testSlugs.has(t.slug)));
    const mWf = fitShare(wfTrainS, winnerS);
    for (const r of wfTestS) {
      const t = tokens.find((u) => u.slug === r.slug);
      if (!t) continue;
      const valueIf = Math.exp(fit.a + fit.b * Math.log(t.tvl / 1e8));
      const share = mWf.predict(r);
      wfResP.push(Math.log(t.mcap / Math.max(1, valueIf * share)));
    }
  }
  const wfCov50P = wfResP.filter((x) => x >= qq.q25 && x <= qq.q75).length / Math.max(1, wfResP.length);
  const wfCov80P = wfResP.filter((x) => x >= qq.q10 && x <= qq.q90).length / Math.max(1, wfResP.length);
  console.log('  WF coverage [q25,q75] on ' + wfResP.length + ' tokened test rows: ' + (100 * wfCov50P).toFixed(1) + '%');
  console.log('  WF coverage [q10,q90]: ' + (100 * wfCov80P).toFixed(1) + '%');
  looProd = { n: res.length, q: qq, looCov50: covQ(qq.q25, qq.q75), looCov80: covQ(qq.q10, qq.q90), wfCov50: wfCov50P, wfCov80: wfCov80P, wfN: wfResP.length };
  const boardTop = rows.filter((r) => r.y === 0 && !(r.tvl >= snap.floor_usd && !r.watch))
    .sort((a, b) => b.tvl - a.tvl).slice(0, 10);
  shareIqr = [];
  for (const r of boardTop) {
    const preds = [];
    for (let b = 0; b < 100; b++) {
      const rngB = rng(2000 + b);
      const sample = [];
      for (let i = 0; i < rows.length; i++) sample.push(rows[Math.floor(rngB() * rows.length)]);
      const m = fitShare(sample, winnerS);
      preds.push(m.predict(r));
    }
    const ps = sortedNums(preds);
    shareIqr.push({ slug: r.slug, name: r.name,
      share: full[winnerS].predict(r),
      q25: quantile(ps, 0.25), q75: quantile(ps, 0.75) });
  }
  console.log('\nShare bootstrap IQR (100 refits) for the 10 largest-TVL board rows:');
  for (const s of shareIqr) {
    console.log('  ' + s.name + ': share ' + (100 * s.share).toFixed(1) + '% IQR ' +
      (100 * s.q25).toFixed(1) + '%–' + (100 * s.q75).toFixed(1) + '%');
  }
}

// ---- Adoption rule (prereg v) ----
const BAR_LOO = 3.3987, BAR_WF = 3.0091;
const adopted = looRes[winner].medMiss < BAR_LOO && wfRes[winner].medMiss < BAR_WF;
console.log('\nADOPTION RULE: winner ' + winner + ' LOO x' + looRes[winner].medMiss.toFixed(4) +
  ' vs bar x' + BAR_LOO + ' | WF x' + wfRes[winner].medMiss.toFixed(4) + ' vs bar x' + BAR_WF);
console.log('DECISION:', adopted ? 'ADOPT new model (value ' + winner + ' + share S' + winnerS + ')' : 'KEEP current model (M2 + S3); board.json stays byte-identical');

const summary = {
  preregSha256: '7f656180d7e2635552030a98072570287e5c4b46116e2030b593416ee1ce2c16',
  valuePopulation: { unscreened: tokensAll.length, screened: n, excludedByReason: exclByReason,
    listedKnown: tokens.filter((t) => t.ageDays !== null).length,
    chgKnown: tokens.filter((t) => t.chg !== null).length,
    thinCategories: Object.keys(catN).sort().filter((c) => catN[c] < 5).map((c) => [c, catN[c]]) },
  loo: looRes, wf: wfRes, placeboBetter, decisions, winner,
  wfSplit: { testable: testable.length, train: wfTrain.length, test: wfTest.length },
  quantiles: q, looCov50: cov(wRes, q.q25, q.q75), looCov80: cov(wRes, q.q10, q.q90),
  wfCov50, wfCov80, wfCov90, printRange,
  sharePopulation: { used: rows.length, of: snap.protocols.length, tokened: nPos,
    excludedByReason: exclByReasonS, excludedTokened: exclTokenedS,
    listedNull: rows.filter((r) => r.listed === null).length,
    cohort: rows.filter((r) => r.listed === COHORT).length,
    chgNull: rows.filter((r) => r.chg === null).length },
  shareCv: cv, shareWf: wfS, shareBoot: boot, shareDecisions: decisionsS, shareWinner: winnerS,
  shareWfSplit: { testable: dated.length, train: wfTrainS.length, test: wfTestS.length,
    trainListed: [wfTrainS[0].listed, wfTrainS[wfTrainS.length - 1].listed],
    testListed: [wfTestS[0].listed, wfTestS[wfTestS.length - 1].listed] },
  shareWinnerCoefficients: winS ? { beta: winS.beta, se: winS.se, medYears: winS.medYears,
    offsets: winS.offsets || {} } : null,
  looProduct: looProd,
  shareIqr,
  adoption: { barLoo: BAR_LOO, barWf: BAR_WF, adopted, valueWinner: winner, shareWinner: winnerS }
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log('\nwrote ' + OUT);
