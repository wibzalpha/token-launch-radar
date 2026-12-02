// tools/v2-audit.mjs — PART B model audit (Phase V2-A).
// Test rules fixed BEFORE looking at results (see header). All fits are OLS
// on log values; all validation is out-of-sample. No randomness, no clock.
// Token table: one row per DISTINCT token that trades with a valid mcap
// (mcap_usd > 0). mcap = median across its rows; TVL/category/change/
// listed/chains from its largest-TVL row (same convention as model.js).
//   B1: OLS ln(mcap) on ln(TVL/100M). Report slope, intercept, SEs, R2, n.
//   B2: two out-of-sample tests, metric = median multiplicative error (x) =
//       median over held-out tokens of max(pred/actual, actual/pred).
//       LOO: fit on the other n-1 tokens, predict the held one.
//       Walk-forward: sort testable tokens (listed_at non-null) by listed_at;
//       train = earlier half, test = later half. Fit once on train.
//       Keep/drop: a term is kept only if its model beats the previous model
//       in BOTH tests (strictly lower median error). Models:
//       M0 current model as built (category median x growth x age, refit on
//          train only); M1 flat global median ratio; M2 size curve (OLS);
//       M3 M2 + category partial pooling, w = n_cat/(n_cat+5) on residuals;
//       M4 M3 + growth term (OLS on clamp(chg,-50,100)/100, null -> 0);
//       M5 M4 + years term (OLS on min(ageDays,1095)/1095, null -> train
//          median); M6 M5 + chain term (OLS on ln(chainCount)).
//   B3: printed low/high from quantiles of the chosen model's LOO residuals.
//       Printed range = central 50% interval [q25,q75]. Coverage measured on
//       LOO residuals (sanity, ~50% by construction) and on the walk-forward
//       test set (honest). Recalibration ladder, set in advance: if the
//       walk-forward 50% coverage is outside [40%,60%], print the 80%
//       interval [q10,q90] and state it as 80%; if that is outside [70%,90%],
//       print [q05,q95] and state it as 90%. Report all three coverages.
//   B4/B5: which judged inputs survived; testable counts; thin categories;
//       years-listed vs years-without-a-token.
import { readFileSync, writeFileSync } from 'node:fs';

const SNAP = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const V1BOARD = '/home/hatch/workspace/proyek/token-radar-01/v1-baseline/board-v1.json';
const OUT = '/home/hatch/workspace/proyek/token-radar-01/v2-audit.json';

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
// OLS by normal equations + Gaussian elimination (deterministic, p <= 5).
// X: array of rows (each [1, x1, ...]); y: array. Returns {beta, rss, n, p}.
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
  // Solve XtX * beta = XtY.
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

const snap = JSON.parse(readFileSync(SNAP, 'utf8'));
const asOf = parseDay(snap.as_of);
const protocols = snap.protocols;

// ---- Token table (one row per distinct token, valid mcap only) ----
const byToken = new Map();
for (const p of protocols) {
  if (p.gecko_id === null && p.symbol === null) continue; // records no token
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
  tokens.push({
    key, name: r.name, slug: r.slug, category: r.category,
    mcap: median(t.mcaps), tvl: t.maxTvl,
    chg: typeof r.change_7d === 'number' ? r.change_7d : null,
    listed: r.listed_at, ageDays: listed !== null && asOf !== null ? asOf - listed : null,
    nchains: (r.chains || []).length
  });
}
const n = tokens.length;
console.log('tokens with valid mcap (one row per distinct token):', n);
console.log('  with listed_at:', tokens.filter((t) => t.ageDays !== null).length);
console.log('  with change_7d:', tokens.filter((t) => t.chg !== null).length);
console.log('  with >1 chain:', tokens.filter((t) => t.nchains > 1).length);

// ---- B1: size curve OLS ----
const xs = tokens.map((t) => Math.log(t.tvl / 1e8));
const ys = tokens.map((t) => Math.log(t.mcap));
const X1 = xs.map((x) => [1, x]);
const fit1 = ols(X1, ys);
const [a1, b1] = fit1.beta;
const ybar = ys.reduce((s, v) => s + v, 0) / n;
let tss = 0;
for (const y of ys) tss += (y - ybar) * (y - ybar);
const r2 = 1 - fit1.rss / tss;
const s2 = fit1.rss / (n - 2);
const xbar = xs.reduce((s, v) => s + v, 0) / n;
let sxx = 0;
for (const x of xs) sxx += (x - xbar) * (x - xbar);
const seB = Math.sqrt(s2 / sxx);
const seA = Math.sqrt(s2 * (1 / n + (xbar * xbar) / sxx));
const residSD = Math.sqrt(s2);
const resid1 = tokens.map((t, i) => ys[i] - (a1 + b1 * xs[i]));
const residSorted = sortedNums(resid1);
console.log('\nB1 size curve: ln(mcap) = a + b * ln(TVL/100M)');
console.log('  n =', n, ' slope b =', b1.toFixed(4), ' (SE', seB.toFixed(4) + ')',
  ' intercept a =', a1.toFixed(4), ' (SE', seA.toFixed(4) + ')', ' R2 =', r2.toFixed(4));
console.log('  residual SD (log units) =', residSD.toFixed(4), ' => x', Math.exp(residSD).toFixed(3));
console.log('  residual quartiles: p25', quantile(residSorted, 0.25).toFixed(3),
  ' median', quantile(residSorted, 0.5).toFixed(3), ' p75', quantile(residSorted, 0.75).toFixed(3));
console.log('  residual min', residSorted[0].toFixed(3), ' max', residSorted[residSorted.length - 1].toFixed(3));

// Flat-ratio implication vs fitted curve at the v1 top 10 TVLs.
const v1 = JSON.parse(readFileSync(V1BOARD, 'utf8'));
const tvlBySlug = new Map(protocols.map((p) => [p.slug, p.tvl_usd]));
const GLOBAL_MED = 0.2138; // v1 global median ratio (recomputed below in M1 too)
console.log('\nB1 top-10: implied/TVL under flat ratio vs fitted size curve');
console.log('  fitted ratio = exp(a)/1e8 * (TVL/1e8)^(b-1); b<1 so the ratio FALLS as TVL grows');
for (const r of v1.rows.slice(0, 10)) {
  const tvl = tvlBySlug.get(r.slug);
  const fitted = (Math.exp(a1) / 1e8) * Math.pow(tvl / 1e8, b1 - 1);
  console.log('  rank', r.rank, r.slug, 'TVL', tvl, ' flat', GLOBAL_MED.toFixed(4), ' fitted', fitted.toFixed(4), ' ratio fitted/flat', (fitted / GLOBAL_MED).toFixed(2) + 'x');
}

// ---- Model predictors (shared) ----
// Each model is a function (trainTokens, testToken) -> predicted mcap.
// Category/global medians for M0/M1 are winsorized [0.001, 5] like model.js.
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
function predictM1(train, t) {
  return t.tvl * benchmarks(train).globalMedian;
}
// OLS size curve (+ optional extra regressors) with category partial pooling.
// extra: array of functions t -> x (for M4/M5/M6). Returns predictor.
function fitPooled(train, extraFns) {
  const X = train.map((t) => [1, Math.log(t.tvl / 1e8), ...extraFns.map((f) => f(t))]);
  const y = train.map((t) => Math.log(t.mcap));
  const fit = ols(X, y);
  // Category partial pooling on residuals: effect = w * mean residual, w = n/(n+5).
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
function yearsX(train) {
  const fb = fallbackAge(train);
  return (t) => Math.min(t.ageDays !== null ? t.ageDays : fb, 1095) / 1095;
}
const chainsX = (t) => Math.log(Math.max(1, t.nchains));
const MODELS = {
  M0: (train, t) => predictM0(train, t),
  M1: (train, t) => predictM1(train, t),
  M2: (train, t) => fitPooled(train, []).predict(t),
  M3: (train, t) => fitPooled(train, []).predict(t), // M2 + pooling (same fitter; pooling inside)
  M4: (train, t) => fitPooled(train, [growthX]).predict(t),
  M5: (train, t) => fitPooled(train, [growthX, yearsX(train)]).predict(t),
  M6: (train, t) => fitPooled(train, [growthX, yearsX(train), chainsX]).predict(t)
};
// Note: M2 and M3 share fitPooled, but M2 must NOT pool. Distinguish:
MODELS.M2 = (train, t) => {
  const X = train.map((u) => [1, Math.log(u.tvl / 1e8)]);
  const y = train.map((u) => Math.log(u.mcap));
  const fit = ols(X, y);
  return Math.exp(fit.beta[0] + fit.beta[1] * Math.log(t.tvl / 1e8));
};
function multErr(pred, actual) { return Math.max(pred / actual, actual / pred); }

// ---- B2 LOO ----
console.log('\nB2 leave-one-out (median multiplicative error, x):');
const looErr = {};
const looPred = {}; // chosen-model residuals filled later
for (const name of Object.keys(MODELS)) {
  const errs = [];
  for (let i = 0; i < tokens.length; i++) {
    const train = tokens.filter((_, j) => j !== i);
    const pred = MODELS[name](train, tokens[i]);
    errs.push(multErr(pred, tokens[i].mcap));
  }
  looErr[name] = median(errs);
  console.log('  ', name, 'LOO median x', median(errs).toFixed(3), ' mean x', (errs.reduce((s, v) => s + v, 0) / errs.length).toFixed(3));
}

// ---- B2 walk-forward ----
const testable = tokens.filter((t) => t.ageDays !== null)
  .sort((a, b) => (a.ageDays - b.ageDays) || (a.slug < b.slug ? -1 : 1));
// ageDays larger = listed earlier. Train = earlier half (larger age), test = later half.
testable.sort((a, b) => b.ageDays - a.ageDays || (a.slug < b.slug ? -1 : 1));
const half = Math.floor(testable.length / 2);
const wfTrain = testable.slice(0, half);
const wfTest = testable.slice(half);
console.log('\nB2 walk-forward: testable tokens (listed_at known):', testable.length,
  ' train (earlier half):', wfTrain.length, ' test (later half):', wfTest.length);
console.log('  train listed range: age', wfTrain[wfTrain.length - 1].ageDays, 'to', wfTrain[0].ageDays, 'days; test listed range: age', wfTest[wfTest.length - 1].ageDays, 'to', wfTest[0].ageDays, 'days');
const wfErr = {};
const wfPred = {};
for (const name of Object.keys(MODELS)) {
  const errs = [];
  for (const t of wfTest) {
    const pred = MODELS[name](wfTrain, t);
    errs.push(multErr(pred, t.mcap));
    if (!wfPred[name]) wfPred[name] = [];
    wfPred[name].push({ slug: t.slug, actual: t.mcap, pred });
  }
  wfErr[name] = median(errs);
  console.log('  ', name, 'walk-forward median x', median(errs).toFixed(3), ' mean x', (errs.reduce((s, v) => s + v, 0) / errs.length).toFixed(3));
}

// ---- B2 keep/drop ----
console.log('\nB2 keep/drop (term kept only if its model beats the previous in BOTH tests):');
const chain = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
const termName = { M2: 'size curve', M3: 'category effect', M4: '7-day growth', M5: 'years listed', M6: 'chain count' };
let winner = 'M1';
for (let i = 1; i < chain.length; i++) {
  const prev = chain[i - 1], cur = chain[i];
  const looBetter = looErr[cur] < looErr[prev];
  const wfBetter = wfErr[cur] < wfErr[prev];
  const kept = looBetter && wfBetter;
  console.log('  ', cur, '(' + termName[cur] + ') vs', prev, ': LOO', looErr[cur].toFixed(3), 'vs', looErr[prev].toFixed(3), looBetter ? 'better' : 'NOT better',
    '| WF', wfErr[cur].toFixed(3), 'vs', wfErr[prev].toFixed(3), wfBetter ? 'better' : 'NOT better', '=>', kept ? 'KEEP' : 'DROP');
  if (kept) winner = cur; else break;
}
console.log('Winner (furthest kept in M1->M6 chain):', winner);
console.log('M0 (current model) for comparison: LOO x', looErr.M0.toFixed(3), ' WF x', wfErr.M0.toFixed(3));
// Diagnostic: coefficients of M4/M5/M6 fit on ALL tokens (is the years term sane?).
function fullFit(extraFns, label) {
  const X = tokens.map((t) => [1, Math.log(t.tvl / 1e8), ...extraFns.map((f) => f(t))]);
  const y = tokens.map((t) => Math.log(t.mcap));
  const fit = ols(X, y);
  console.log('  ', label, 'coefficients [intercept, lnTVL, ...]:', fit.beta.map((b) => b.toFixed(3)).join(', '));
}
fullFit([growthX], 'M4 full-data');
fullFit([growthX, yearsX(tokens)], 'M5 full-data');
fullFit([growthX, yearsX(tokens), chainsX], 'M6 full-data');

// ---- B3 range honesty for the winner ----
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
console.log('\nB3 range honesty (' + winner + ' LOO residuals, log units):');
console.log('  quantiles: q05', q.q05.toFixed(3), ' q10', q.q10.toFixed(3), ' q25', q.q25.toFixed(3), ' q75', q.q75.toFixed(3), ' q90', q.q90.toFixed(3), ' q95', q.q95.toFixed(3));
function cov(resids, lo, hi) {
  let c = 0;
  for (const r of resids) if (r >= lo && r <= hi) c++;
  return c / resids.length;
}
console.log('  LOO coverage [q25,q75] (stated 50%):', (100 * cov(wRes, q.q25, q.q75)).toFixed(1) + '%');
console.log('  LOO coverage [q10,q90] (stated 80%):', (100 * cov(wRes, q.q10, q.q90)).toFixed(1) + '%');
// Walk-forward residuals for the winner (fit once on train).
const wfRes = [];
for (const t of wfTest) {
  const pred = MODELS[winner](wfTrain, t);
  wfRes.push(Math.log(t.mcap / pred));
}
const wfCov50 = cov(wfRes, q.q25, q.q75);
const wfCov80 = cov(wfRes, q.q10, q.q90);
const wfCov90 = cov(wfRes, q.q05, q.q95);
console.log('  WF coverage [q25,q75] (stated 50%):', (100 * wfCov50).toFixed(1) + '% (n=' + wfRes.length + ')');
console.log('  WF coverage [q10,q90] (stated 80%):', (100 * wfCov80).toFixed(1) + '%');
console.log('  WF coverage [q05,q95] (stated 90%):', (100 * wfCov90).toFixed(1) + '%');
let printRange = '50% [q25,q75]';
if (wfCov50 < 0.40 || wfCov50 > 0.60) {
  if (wfCov80 >= 0.70 && wfCov80 <= 0.90) printRange = '80% [q10,q90]';
  else if (wfCov90 >= 0.80 && wfCov90 <= 1.00) printRange = '90% [q05,q95]';
  else printRange = '80% [q10,q90] (still off; widest honest ladder step)';
}
console.log('  Recalibration ladder: printed range =', printRange);

// ---- B5 thin categories ----
const catN = {};
for (const t of tokens) catN[t.category] = (catN[t.category] || 0) + 1;
const thin = Object.keys(catN).sort().filter((c) => catN[c] < 5);
console.log('\nB5 categories among the', n, 'testable tokens:', Object.keys(catN).length, 'distinct');
console.log('  thin (n<5):', thin.map((c) => c + ':' + catN[c]).join(', '));
console.log('  n<3:', Object.keys(catN).filter((c) => catN[c] < 3).map((c) => c + ':' + catN[c]).join(', ') || 'none');
console.log('  tokens with change_7d null:', tokens.filter((t) => t.chg === null).length);
console.log('  tokens with listed_at null:', tokens.filter((t) => t.ageDays === null).length);
console.log('  tokens in the 2025-05-20 cohort:', tokens.filter((t) => t.listed === '2025-05-20').length);

const summary = {
  n, b1: { slope: b1, seSlope: seB, intercept: a1, seIntercept: seA, r2, residSD },
  looErr, wfErr, winner, wfTestable: testable.length, wfTrain: wfTrain.length, wfTest: wfTest.length,
  quantiles: q, looCov50: cov(wRes, q.q25, q.q75), looCov80: cov(wRes, q.q10, q.q90),
  wfCov50, wfCov80, wfCov90, printRange,
  thinCategories: thin.map((c) => [c, catN[c]])
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log('\nwrote', OUT);
