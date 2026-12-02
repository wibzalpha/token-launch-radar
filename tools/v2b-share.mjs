// tools/v2b-share.mjs — PART A (Phase V2-B1). Rules fixed BEFORE looking at
// results; this header is the rulebook. All fits are deterministic, no
// randomness except seeded generators named here, no clock.
//
// A1 POPULATION. Outcome y = 1 if a protocol records a token (gecko_id OR
// symbol non-null), 0 if it records no token (both null). Rows used: all
// 758 snapshot protocols MINUS rows the product screen removes, because for
// them the question is meaningless (they are a wrapped/staked/bridged
// product, a version, or an exchange product of a protocol that trades).
// The screen is the same rule as model.js: category in {Bridge, Canonical
// Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, CEX}, a whole word
// wrapped/staked/staking in the name, a name beginning with an exchange
// name, or a version marker at the end of the name. Held-out rows ARE in
// (they record no token); watchlist rows ARE in. Counts are printed.
// A1 FEATURES (same for every candidate; no other inputs).
//   lnTVL  = ln(TVL/100M)
//   years  = ageDays/365.25 where ageDays = as_of - listed_at; listed_at
//            null OR cohort '2025-05-20' -> the TRAIN median years (the
//            cohort date is a bulk-onboarding artifact, not a tracking
//            start, so cohort rows are treated as age-unknown; the median
//            is computed on train rows with known, non-cohort age only).
//   growth = clamp(change_7d, -50, 100)/100; null -> 0.
//   chains = ln(number of chains), at least 1.
//   category effect: a shrunk offset per category (see fitting).
// A2 FITTING. Logistic regression by IRLS (Newton), ridge lambda = 1.0 on
// every coefficient except the intercept (mild stabiliser, fixed in
// advance), exactly 25 iterations from beta = 0 (deterministic). Solve by
// Gaussian elimination with partial pivoting. Standard errors from the
// inverse observed information (X' W X + lambda I)^-1 at the final fit.
// Category effect (two-stage, computed on the TRAIN rows only): fit the
// logistic part first; for each category c, raw offset = mean(y - p) /
// mean(p (1 - p)) over train rows in c (one Newton step for a category
// intercept); offset = (n_c / (n_c + 5)) * raw, clipped to [-2, 2].
// Unseen category -> offset 0.
// A2 CANDIDATES, added in this order (each compared with the previous):
//   S0 base rate (intercept only); S1 S0 + years; S2 S1 + lnTVL;
//   S3 S2 + growth; S4 S3 + category effect; S5 S4 + chains.
// A2 TESTS. Metric: Brier score (mean (p - y)^2); log-loss reported too
// (p clipped to [1e-15, 1 - 1e-15]). (a) Ten-fold cross-validation: rows
// sorted by slug, shuffled once with mulberry32(seed 20261202), folds are
// contiguous blocks. (b) Walk-forward: rows with listed_at non-null,
// sorted by listed_at ascending (slug tiebreak); train = earlier half,
// test = later half; counts printed. A term is KEPT only if its candidate
// lowers the held-out Brier in BOTH tests versus the previous kept model
// AND its coefficient keeps its sign in at least 90 of 100 seeded
// bootstrap refits (mulberry32 seeds 1000..1099, resample rows with
// replacement, refit the candidate; for S4 the check is the sign of the
// largest-|offset| category's offset). Chain stops at the first DROP.
// A3 NAMING. The fitted quantity is "the share of comparable protocols
// that already record a token", read from the snapshot's cross-section.
// It is NOT a probability that this protocol will issue a token, and the
// report quotes the RULES sentence before using it.
// A4 PRODUCT. Candidate headline value = value-if-launched (the tested
// size curve, unchanged) x that share. Whether it fits the RULES
// definition of implied value is judged in the report AFTER the numbers,
// quoting RULES line 8; the statistical win is necessary, not sufficient.
// A5 RANGE. Printed range for the product comes from leave-one-out
// product residuals: for each of the 128 tokened rows with a valid mcap,
// refit BOTH models on the other rows, predict the product, residual =
// log(actual mcap / product prediction); printed low/high = prediction x
// exp([q25, q75]) of those residuals. The share's own uncertainty is
// carried inside those residuals (each LOO refit refits the share model
// too) and is reported separately as the bootstrap IQR of the share for
// the top rows (100 seeded refits of both models). Coverage of the
// printed range is measured on the walk-forward test rows (tokened rows
// with a valid mcap there) and reported; for board rows themselves there
// is no actual value to check against, and that limit is stated.
// A6 REPORT. Before/after top 30 and rank moves are printed by the
// report step from the JSON written here.
import { readFileSync, writeFileSync } from 'node:fs';

const SNAP = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const OUT = '/home/hatch/workspace/proyek/token-radar-01/v2b-share.json';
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
// Seeded generator (mulberry32), deterministic.
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Solve A x = b by Gaussian elimination with partial pivoting. A is
// modified in place (caller passes a copy). Returns x.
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

// ---- Product screen (same rule as model.js) ----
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
const watch = new Set(snap.watchlist);

// ---- A1: population ----
const exclByReason = { category: 0, word: 0, exchange: 0, version: 0 };
const exclTokened = { category: 0, word: 0, exchange: 0, version: 0 };
const rows = [];
for (const p of snap.protocols) {
  const why = prodExcl(p);
  const y = (p.gecko_id !== null || p.symbol !== null) ? 1 : 0;
  if (why) { exclByReason[why]++; if (y) exclTokened[why]++; continue; }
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
console.log('A1 population: used', rows.length, 'of', snap.protocols.length,
  '| tokened (y=1)', nPos, '(' + (100 * nPos / rows.length).toFixed(1) + '%)',
  '| no token', rows.length - nPos);
console.log('  excluded by product screen:', JSON.stringify(exclByReason),
  'of which tokened:', JSON.stringify(exclTokened));
console.log('  used rows with listed_at null:', rows.filter((r) => r.listed === null).length,
  '| cohort 2025-05-20 (age treated unknown):', rows.filter((r) => r.listed === COHORT).length,
  '| change_7d null:', rows.filter((r) => r.chg === null).length);
console.log('  watchlist rows in population:', rows.filter((r) => r.watch).length);

function trainMedianYears(train) {
  const ages = train.filter((r) => r.ageDays !== null).map((r) => r.ageDays / 365.25);
  const m = median(ages);
  return m === null ? 1 : m;
}
// Design row for a candidate stage, given the train median years.
function design(r, stage, medYears) {
  const years = r.ageDays !== null ? r.ageDays / 365.25 : medYears;
  const x = [1];
  if (stage >= 1) x.push(years);
  if (stage >= 2) x.push(r.lnTvl);
  if (stage >= 3) x.push(r.growth);
  if (stage >= 5) x.push(Math.log(r.nchains));
  return x;
}
// Fit a logistic model for a stage on train rows. Returns {beta, se,
// medYears, offsets, predict(row)}; offsets only for stage >= 4.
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
  // Standard errors from the inverse information at the final fit.
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0));
  for (let i = 0; i < X.length; i++) {
    let z = 0;
    for (let a = 0; a < p; a++) z += X[i][a] * beta[a];
    const pr = sigmoid(z);
    const w = Math.max(1e-6, Math.min(0.25, pr * (1 - pr)));
    for (let a = 0; a < p; a++) for (let b = 0; b < p; b++) XtX[a][b] += X[i][a] * X[i][b] * w;
  }
  for (let a = 1; a < p; a++) XtX[a][a] += LAMBDA;
  // Invert XtX by solving against unit vectors.
  const se = [];
  for (let a = 0; a < p; a++) {
    const e = new Array(p).fill(0); e[a] = 1;
    const col = solve(XtX.map((row) => row.slice()), e);
    se.push(Math.sqrt(Math.max(0, col[a])));
  }
  // Category offsets (stage >= 4), two-stage on train residuals.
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

// ---- A2: ten-fold CV (seeded) ----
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
  cv[stage] = { brier: brier(ps, ys), logloss: logloss(ps, ys) };
  console.log('  CV stage S' + stage + ': Brier ' + cv[stage].brier.toFixed(4) +
    ' log-loss ' + cv[stage].logloss.toFixed(4));
}

// ---- A2: walk-forward (earlier-listed train, later-listed test) ----
const dated = rows.filter((r) => r.listed !== null)
  .sort((a, b) => (a.listed < b.listed ? -1 : a.listed > b.listed ? 1 : (a.slug < b.slug ? -1 : 1)));
const half = Math.floor(dated.length / 2);
const wfTrain = dated.slice(0, half), wfTest = dated.slice(half);
console.log('  WF: testable (listed_at known)', dated.length, '| train (earlier)', wfTrain.length,
  'listed', wfTrain[0].listed, 'to', wfTrain[wfTrain.length - 1].listed,
  '| test (later)', wfTest.length, 'listed', wfTest[0].listed, 'to', wfTest[wfTest.length - 1].listed);
const wf = {};
for (let stage = 0; stage <= 5; stage++) {
  let ps;
  if (stage === 0) {
    const prev = wfTrain.filter((r) => r.y === 1).length / wfTrain.length;
    ps = wfTest.map(() => prev);
  } else {
    const m = fitShare(wfTrain, stage);
    ps = wfTest.map((r) => m.predict(r));
  }
  const ys = wfTest.map((r) => r.y);
  wf[stage] = { brier: brier(ps, ys), logloss: logloss(ps, ys) };
  console.log('  WF stage S' + stage + ': Brier ' + wf[stage].brier.toFixed(4) +
    ' log-loss ' + wf[stage].logloss.toFixed(4));
}

// ---- A2: bootstrap sign stability (100 seeded refits per candidate) ----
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
    const idx = stage === 1 ? 1 : stage === 2 ? 2 : stage === 3 ? 3 : 4; // beta index of the new term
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

// ---- A2: keep/drop chain ----
console.log('\nA2 keep/drop (kept only if Brier is lower in BOTH tests AND sign stable >=90/100):');
const names = { 0: 'S0 base rate', 1: 'S1 + years', 2: 'S2 + lnTVL', 3: 'S3 + growth', 4: 'S4 + category', 5: 'S5 + chains' };
let winner = 0;
const decisions = { 0: 'KEEP (baseline)' };
for (let stage = 1; stage <= 5; stage++) {
  const prev = winner;
  const cvBetter = cv[stage].brier < cv[prev].brier;
  const wfBetter = wf[stage].brier < wf[prev].brier;
  const stable = boot[stage].same >= 90;
  const kept = cvBetter && wfBetter && stable;
  decisions[stage] = kept ? 'KEEP' : 'DROP';
  console.log('  ' + names[stage] + ' vs ' + names[prev] + ': CV Brier ' + cv[stage].brier.toFixed(4) +
    ' vs ' + cv[prev].brier.toFixed(4) + (cvBetter ? ' better' : ' NOT better') +
    ' | WF Brier ' + wf[stage].brier.toFixed(4) + ' vs ' + wf[prev].brier.toFixed(4) + (wfBetter ? ' better' : ' NOT better') +
    ' | sign ' + boot[stage].same + '/100' + (stable ? '' : ' (unstable)') + ' => ' + decisions[stage]);
  if (kept) winner = stage; else break;
}
console.log('Winner (furthest kept): S' + winner + ' (' + names[winner] + ')');

// ---- Full-fit coefficients of the winner ----
const win = winner === 0 ? null : full[winner];
if (win) {
  const labels = ['intercept', 'years', 'lnTVL', 'growth', 'lnChains'].slice(0, win.beta.length);
  console.log('\nWinner S' + winner + ' full-fit coefficients (n=' + rows.length + ', median years ' + win.medYears.toFixed(2) + '):');
  win.beta.forEach((b, i) => console.log('  ' + labels[i] + ': ' + b.toFixed(4) + ' (SE ' + win.se[i].toFixed(4) + ')'));
  if (winner >= 4) {
    const offs = Object.keys(win.offsets).sort((a, b) => win.offsets[b] - win.offsets[a]);
    console.log('  category offsets (shrunk, clipped [-2,2]): ' + offs.map((c) => c + ':' + win.offsets[c].toFixed(2)).join(', '));
  }
}

// ---- A5: LOO product residuals (size curve x share) for held-out coverage ----
let looProd = null;
let shareIqr = null;
if (winner > 0) {
  // Size-curve fit tokens (same table as V2-A): one row per distinct token
  // with a valid mcap; mcap = median across its rows, TVL from largest row.
  const byToken = new Map();
  for (const p of snap.protocols) {
    if (p.gecko_id === null && p.symbol === null) continue;
    const key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
    let t = byToken.get(key);
    if (!t) { t = { mcaps: [], maxTvl: 0, row: null }; byToken.set(key, t); }
    if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
    if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.row = p; }
  }
  const toks = [];
  for (const [key, t] of [...byToken.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    if (!t.mcaps.length || t.maxTvl <= 0 || !t.row) continue;
    toks.push({ slug: t.row.slug, mcap: median(t.mcaps), tvl: t.maxTvl });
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
  const shareRowBySlug = new Map(rows.map((r) => [r.slug, r]));
  const res = [];
  for (let i = 0; i < toks.length; i++) {
    const rest = toks.filter((_, j) => j !== i);
    const fit = fitSize(rest);
    const t = toks[i];
    const valueIf = Math.exp(fit.a + fit.b * Math.log(t.tvl / 1e8));
    const sr = shareRowBySlug.get(t.slug);
    let share = null;
    if (sr) {
      const trainRows = rows.filter((r) => r.slug !== t.slug);
      const m = fitShare(trainRows, winner);
      share = m.predict(sr);
    }
    if (share === null) continue;
    const prod = Math.max(1, valueIf * share);
    res.push({ slug: t.slug, actual: t.mcap, pred: prod, resid: Math.log(t.mcap / prod), share });
  }
  const rs = sortedNums(res.map((r) => r.resid));
  const q = { q25: quantile(rs, 0.25), q75: quantile(rs, 0.75), q10: quantile(rs, 0.10), q90: quantile(rs, 0.90) };
  const cov = (lo, hi) => res.filter((r) => r.resid >= lo && r.resid <= hi).length / res.length;
  console.log('\nA5 LOO product residuals (n=' + res.length + ' tokened rows with valid mcap):');
  console.log('  quantiles: q25 ' + q.q25.toFixed(3) + ' q75 ' + q.q75.toFixed(3) +
    ' q10 ' + q.q10.toFixed(3) + ' q90 ' + q.q90.toFixed(3));
  console.log('  LOO coverage [q25,q75] (stated 50%): ' + (100 * cov(q.q25, q.q75)).toFixed(1) + '%');
  console.log('  LOO coverage [q10,q90] (stated 80%): ' + (100 * cov(q.q10, q.q90)).toFixed(1) + '%');
  console.log('  product range factors: low x' + Math.exp(q.q25).toFixed(3) + ' high x' + Math.exp(q.q75).toFixed(3) +
    ' (span x' + Math.exp(q.q75 - q.q25).toFixed(1) + ')');
  // Walk-forward coverage of the same printed interval.
  const wfRes = [];
  {
    // Size curve fit WITHOUT the test rows (no leakage from test mcaps).
    const testSlugs = new Set(wfTest.map((r) => r.slug));
    const fit = fitSize(toks.filter((t) => !testSlugs.has(t.slug)));
    const mWf = fitShare(wfTrain, winner);
    for (const r of wfTest) {
      const t = toks.find((u) => u.slug === r.slug);
      if (!t) continue;
      const valueIf = Math.exp(fit.a + fit.b * Math.log(t.tvl / 1e8));
      const share = mWf.predict(r);
      wfRes.push(Math.log(t.mcap / Math.max(1, valueIf * share)));
    }
  }
  const wfCov50 = wfRes.filter((x) => x >= q.q25 && x <= q.q75).length / Math.max(1, wfRes.length);
  const wfCov80 = wfRes.filter((x) => x >= q.q10 && x <= q.q90).length / Math.max(1, wfRes.length);
  console.log('  WF coverage [q25,q75] on ' + wfRes.length + ' tokened test rows: ' + (100 * wfCov50).toFixed(1) + '%');
  console.log('  WF coverage [q10,q90]: ' + (100 * wfCov80).toFixed(1) + '%');
  looProd = { n: res.length, q, looCov50: cov(q.q25, q.q75), looCov80: cov(q.q10, q.q90), wfCov50, wfCov80, wfN: wfRes.length };
  // Bootstrap IQR of the share for the top board rows (diagnostic): refit
  // the winner 100 times on bootstrap samples of the share population and
  // predict the share for the 10 largest-TVL board rows (y=0, not held out).
  const boardTop = rows.filter((r) => r.y === 0 && !(r.tvl >= snap.floor_usd && !r.watch))
    .sort((a, b) => b.tvl - a.tvl).slice(0, 10);
  shareIqr = [];
  for (const r of boardTop) {
    const preds = [];
    for (let b = 0; b < 100; b++) {
      const rngB = rng(2000 + b);
      const sample = [];
      for (let i = 0; i < rows.length; i++) sample.push(rows[Math.floor(rngB() * rows.length)]);
      const m = fitShare(sample, winner);
      preds.push(m.predict(r));
    }
    const ps = sortedNums(preds);
    shareIqr.push({ slug: r.slug, name: r.name,
      share: full[winner].predict(r),
      q25: quantile(ps, 0.25), q75: quantile(ps, 0.75) });
  }
  console.log('\nShare bootstrap IQR (100 refits) for the 10 largest-TVL board rows:');
  for (const s of shareIqr) {
    console.log('  ' + s.name + ': share ' + (100 * s.share).toFixed(1) + '% IQR ' +
      (100 * s.q25).toFixed(1) + '%–' + (100 * s.q75).toFixed(1) + '%');
  }
}

const summary = {
  population: { used: rows.length, of: snap.protocols.length, tokened: nPos,
    excludedByReason: exclByReason, excludedTokened: exclTokened,
    listedNull: rows.filter((r) => r.listed === null).length,
    cohort: rows.filter((r) => r.listed === COHORT).length,
    chgNull: rows.filter((r) => r.chg === null).length },
  cv, wf, boot, decisions, winner,
  wfSplit: { testable: dated.length, train: wfTrain.length, test: wfTest.length,
    trainListed: [wfTrain[0].listed, wfTrain[wfTrain.length - 1].listed],
    testListed: [wfTest[0].listed, wfTest[wfTest.length - 1].listed] },
  winnerCoefficients: win ? { beta: win.beta, se: win.se, medYears: win.medYears,
    offsets: win.offsets || {} } : null,
  looProduct: looProd,
  shareIqr,
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log('\nwrote ' + OUT);
