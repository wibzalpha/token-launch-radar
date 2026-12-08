// tools/check.mjs — validates the built board against RULES.txt exactly, runs
// main.ts twice into fresh output dirs, diffs every byte, times both runs, and
// reports the dossier text size and its "left out" line. Dev only; main.ts must
// not depend on it. Run with Node 22: node tools/check.mjs [--repo <dir>].
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const repo = process.argv.includes('--repo') ? process.argv[process.argv.indexOf('--repo') + 1] : process.cwd();
const snapPath = '/home/hatch/workspace/makefun-kit/input/snapshot.json';
const base = '/tmp/token-radar-check';
const out1 = join(base, 'out1'), out2 = join(base, 'out2');
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  —  ' + detail : ''));
}

const snapshot = JSON.parse(readFileSync(snapPath, 'utf8'));
const watch = new Set(snapshot.watchlist);
const slugs = new Set(snapshot.protocols.map((p) => p.slug));

// 1. Static checks: no wall-clock, no randomness, no network, no name lists.
const mainSrc = readFileSync(join(repo, 'main.ts'), 'utf8');
const modelSrc = readFileSync(join(repo, 'dashboard', 'model.js'), 'utf8');
const appSrc = readFileSync(join(repo, 'dashboard', 'app.js'), 'utf8');
for (const [file, src] of [['main.ts', mainSrc], ['model.js', modelSrc], ['app.js', appSrc]]) {
  for (const bad of ['Date.now', 'new Date(', 'Math.random', 'fetch(']) {
    check(`no ${bad} in ${file}`, !src.includes(bad));
  }
}
const leaked = snapshot.watchlist.filter((s) => modelSrc.includes(s));
check('model.js carries no watchlist slug (no name list)', leaked.length === 0, leaked.length ? leaked.slice(0, 5).join(',') : '0 of 40 present');

// 2. Run main.ts twice, from a different working directory, timed.
rmSync(base, { recursive: true, force: true });
mkdirSync(base, { recursive: true });
const times = [];
for (const [i, out] of [[1, out1], [2, out2]]) {
  const t0 = performance.now();
  try {
    execFileSync(process.execPath, [join(repo, 'main.ts'), '--input', '/home/hatch/workspace/makefun-kit/input'], {
      cwd: '/tmp', env: { ...process.env, MAKEFUN_OUTPUT_DIR: out, TZ: 'UTC' }, timeout: 120000, stdio: 'pipe'
    });
    times.push(((performance.now() - t0) / 1000).toFixed(2) + 's');
    check(`run ${i} completes (exit 0, <120s)`, true, times[i - 1]);
  } catch (e) {
    times.push('failed');
    check(`run ${i} completes (exit 0, <120s)`, false, String(e.status) + ' ' + (e.stderr || e.stdout || e.message).toString().slice(0, 300));
  }
}

// 3. Byte-diff every file between the two runs.
function tree(dir, prefix) {
  const out = {};
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name), rel = prefix ? prefix + '/' + name : name;
    if (statSync(path).isDirectory()) Object.assign(out, tree(path, rel));
    else out[rel] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return out;
}
let identical = false, diffDetail = '';
try {
  const a = tree(out1, ''), b = tree(out2, '');
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diffs = [...keys].filter((k) => a[k] !== b[k]);
  identical = diffs.length === 0;
  diffDetail = `${Object.keys(a).length} files, ${diffs.length} differ` + (diffs.length ? ': ' + diffs.slice(0, 5).join(',') : '');
} catch (e) { diffDetail = String(e.message); }
check('two runs byte-identical', identical, diffDetail);

// 4. board.json validation against RULES.txt.
const boardPath = join(out1, 'board.json');
const boardBytes = statSync(boardPath).size;
const board = JSON.parse(readFileSync(boardPath, 'utf8'));
const rows = board.rows;
check('board.json <= 8 MiB', boardBytes <= 8 * 1024 * 1024, boardBytes + ' bytes');
check('row count exactly 213 (V9: 0 held out, 1 family duplicate)', rows.length === 213, String(rows.length));
let badSlug = 0, badRank = false, badMono = false, badSteps = 0, badValue = 0;
const seen = new Set();
let prev = Infinity, allEqual = rows.length > 1;
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  if (!slugs.has(r.slug)) badSlug++;
  if (seen.has(r.slug)) badSlug++;
  seen.add(r.slug);
  if (r.rank !== i + 1) badRank = true;
  if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100000000000000) badValue++;
  if (r.implied_value_usd > prev) badMono = true;
  prev = r.implied_value_usd;
  if (i > 0 && r.implied_value_usd !== rows[0].implied_value_usd) allEqual = false;
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 6 || r.farm_steps.length > 10) badSteps++;
  else for (const s of r.farm_steps) { const t = typeof s === 'string' ? s.trim() : ''; if (t.length < 20 || t.length > 600) badSteps++; }
}
check('every slug in snapshot, unique', badSlug === 0, badSlug + ' bad');
check('ranks exactly 1..N once each', !badRank);
check('implied value never rises as rank ascends', !badMono);
check('values not all equal', !allEqual);
check('implied values positive integers <= 1e14', badValue === 0, badValue + ' bad');
check('farm_steps 6..10 x 20..600 chars (trimmed)', badSteps === 0, badSteps + ' bad');
const covered = snapshot.watchlist.filter((w) => seen.has(w)).length;
const outside = rows.filter((r) => !watch.has(r.slug)).length;
check('watchlist coverage 40/40', covered === 40, covered + '/40');
check('at least 60 rows outside watchlist', outside >= 60, String(outside));

// 4a2. Fee budget (A2, V2-C): the plan is a table in data.js (field 23: 8 steps
// of [action, cost, hands-on minutes, wait weeks]; field 24 meta: [chain, tier,
// fee lo, fee hi, capital range, weeks, exit TVL, fee total, minutes total]).
// Cost of a step = the fee-tier midpoint x its transaction count, so the
// fee total must equal the sum of the step costs, the minutes total the sum
// of the step minutes, and every step cost must be the tier midpoint x a
// whole number of transactions (within $0.005 of rounding). The page shows
// the costs under "Assumed cost" / "Assumed time" headings (checked in 4b).
await import(join(repo, 'dashboard', 'model.js'));
const M = globalThis.RadarModel;
const dataJs = readFileSync(join(out1, 'data.js'), 'utf8');
const radar = JSON.parse(dataJs.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
let badFee = 0, badCaveat = 0, feeDetail = '';
for (const r of radar.rows) {
  const plan = r[23], meta = r[24];
  const mid = (meta[2] + meta[3]) / 2;
  const sumCost = plan.reduce((a, s) => a + s[1], 0);
  const sumMins = plan.reduce((a, s) => a + s[2], 0);
  if (plan.length !== 8 || Math.abs(Math.round(sumCost * 100) / 100 - meta[7]) > 0.005 || sumMins !== meta[8]) { badFee++; feeDetail = r[0] + ' totals'; continue; }
  for (const s of plan) {
    if (s[1] !== 0 && Math.abs(s[1] - mid * Math.round(s[1] / mid)) > 0.006) { badFee++; feeDetail = r[0] + ' cost ' + s[1] + ' not tier-mid x tx'; break; }
  }
  // A2: wherever the fee tier chose the chain, the step must carry the caveat.
  const s1 = r[13][0];
  if (s1.includes('cheapest-fee chain') && !s1.includes('snapshot lists chains, not per-chain TVL')) badCaveat++;
}
check('fee budget in every plan (A2: cost = fee-tier midpoint x tx, totals match the table)', badFee === 0, badFee + ' bad' + (feeDetail ? ' e.g. ' + feeDetail : ''));
check('liquidity caveat wherever the fee tier chose the chain', badCaveat === 0, badCaveat + ' missing');
// records no token, passes the product screen, at or above the floor, not on the
// sealed watchlist. Must be exactly the 20 rows in data.js, none of them on the board.
const EXC_CAT = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WORD_RE = /\b(wrapped|staked|staking)\b/i;
const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCH = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
function productExcluded(p) {
  if (EXC_CAT.has(p.category)) return true;
  if (WORD_RE.test(p.name)) return true;
  if (EXCH.some((e) => p.name.indexOf(e) === 0)) return true;
  if (VERSION_RE.test(p.name)) return true;
  return false;
}
const heldExpected = snapshot.protocols
  .filter((p) => p.gecko_id === null && p.symbol === null && !productExcluded(p) && p.tvl_usd >= snapshot.floor_usd && !watch.has(p.slug))
  .map((p) => p.slug).sort();
const heldActual = (radar.heldOut || []).map((h) => h[0]).sort();
const heldOnBoard = heldActual.filter((s) => seen.has(s)).length;
check('held-out list is empty (V9: D3 rule superseded, 0 held out)', heldActual.length === 0, heldActual.length + ' rows');
check('the 20 former held-out rows are all on the board now', heldExpected.every((s) => seen.has(s)) && heldExpected.length === 20, heldExpected.filter((s) => !seen.has(s)).length + ' missing of ' + heldExpected.length);
check('no held-out slug appears on the board', heldOnBoard === 0, heldOnBoard + ' on board');
// V9 family dedupe (tools/prereg-v9.md): exactly one exclusion, aera-v2,
// kept aera-v3 (higher TVL) on the board; every board row records no token
// and is not category-excluded.
const dupRows = radar.dupExcluded || [];
check('exactly one family duplicate excluded: aera-v2, kept aera-v3 on the board', dupRows.length === 1 && dupRows[0][0] === 'aera-v2' && dupRows[0][4] === 'Aera V3' && seen.has('aera-v3') && !seen.has('aera-v2'), JSON.stringify(dupRows));
check('every board row records no token and is not category-excluded', rows.every((r) => { const p = snapshot.protocols.find((x) => x.slug === r.slug); return p.gecko_id === null && p.symbol === null && !EXC_CAT.has(p.category); }), '');
// 4b. Labelling convention (A2, V2-C): a snapshot figure inside a plan step
// carries an " S" tag (TVL as $x.xB/M, the 7-day % change, the age in days);
// cost/time/capital figures are assumptions shown under the plan table's
// "Assumed cost" / "Assumed time" headings with one legend line, not
// labelled per sentence. The structured plan (field 23) and its totals
// (field 24) are verified by the fee-budget check above.
let badTag = 0, tagDetail = '';
for (const r of radar.rows) {
  for (const s of r[13]) {
    for (const m of s.matchAll(/\$[0-9]+(?:\.[0-9]+)?[BM]/g)) {
      if (s.slice(m.index + m[0].length, m.index + m[0].length + 2) !== ' S') { badTag++; tagDetail = r[0] + ' ' + m[0]; }
    }
    for (const m of s.matchAll(/[+-]?[0-9]+\.[0-9]+%/g)) {
      if (s.slice(m.index + m[0].length, m.index + m[0].length + 2) !== ' S') { badTag++; tagDetail = r[0] + ' ' + m[0]; }
    }
    for (const m of s.matchAll(/\([0-9]+d\)/g)) { badTag++; tagDetail = r[0] + ' ' + m[0]; }
  }
}
check('snapshot figures in plans carry the S tag (A2)', badTag === 0, badTag + ' untagged' + (tagDetail ? ' e.g. ' + tagDetail : ''));
check('plan table labels cost/time as Assumed, with an S legend (A2)', appSrc.includes('Assumed cost') && appSrc.includes('Assumed time') && appSrc.includes('S = a figure from the snapshot'), '');
// 4c. Wording audit (D8) across the whole dashboard source.
const dashSrc = ['index.html', 'app.js', 'app.css', 'model.js'].map((f) => readFileSync(join(repo, 'dashboard', f), 'utf8')).join('\n');
const banned = ['has no token', 'will launch', 'will issue', 'expected return', 'guaranteed', 'airdrop'];
const foundBanned = banned.filter((b) => dashSrc.toLowerCase().includes(b));
check('wording audit: no banned phrasing in dashboard source', foundBanned.length === 0, foundBanned.join(', ') || 'clean');
check('wording audit: no "every number" claim (A1: some cells are recorded)', !/every number/i.test(dashSrc), '');
check('wording audit: "records no token" used, NFA line present (in data.js output)', dataJs.includes('records no token') && dataJs.includes('Not financial advice'), '');
// 4d. Disclosures (D6): both rows disclosed in the data.js output (cut 8 moved
// the text out of app.js into main.ts), and outside the value path: model.js
// (the valuation) never mentions them, and the page states they never feed it.
const disc = radar.disclosures || {};
const discOk = disc['bittensor-dtao'] && disc['bittensor-dtao'].includes('already trades') && disc['bittensor-dtao'].includes('hypothetical for the row as recorded') &&
  disc['usdd'] && disc['usdd'].includes('already trades') && disc['usdd'].includes('hypothetical for the row as recorded');
const discOutside = !modelSrc.includes('already trades') && !modelSrc.includes('disclosures') && appSrc.includes('never feed the valuation');
check('disclosures for dTAO and USDD present, outside the value path', discOk && discOutside, discOk ? (discOutside ? '' : 'valuation path not clean') : 'missing disclosure text');
let badRange = 0;
for (const r of radar.rows) {
  if (!(r[7] <= r[6] && r[6] <= r[8])) badRange++;
}
check('range contains the point estimate (low <= implied <= high)', badRange === 0, badRange + ' bad of ' + radar.rows.length);
// V2-B2 product (D18/D19): implied = value-if x share, range = value-if
// range x share, value-if = the size curve at the row's TVL, and the
// bootstrap IQR brackets the share. Shares are stored rounded to 4 dp and
// the product is computed from the rounded share, so the identities are exact.
let badProduct = 0, badValueIf = 0, badBoot = 0;
const fitV = radar.fit;
for (const r of radar.rows) {
  if (Math.round(r[18] * r[17]) !== r[6]) badProduct++;
  if (Math.round(r[19] * r[17]) !== r[7]) badProduct++;
  if (Math.round(r[20] * r[17]) !== r[8]) badProduct++;
  const pred = Math.exp(fitV.a + fitV.b * Math.log(r[3] / 1e8));
  if (Math.abs(r[18] - pred) > 1) badValueIf++;
  if (!(r[21] <= r[17] && r[17] <= r[22] && r[21] > 0 && r[22] < 1)) badBoot++;
}
check('implied = value-if x share, range = value-if range x share (D18/D19)', badProduct === 0, badProduct + ' bad');
check('value-if matches the size curve at the row TVL', badValueIf === 0, badValueIf + ' bad');
check('share bootstrap IQR brackets the share (D19)', badBoot === 0, badBoot + ' bad');
// A2 (Phase 6): a 7-day move of at least the extreme threshold must carry the
// reason. V2-B1: the data-check label (field 9) must follow the reasons
// (field 12) through the model's DATA_WORDS, or be 'complete' with no reasons;
// there is no confidence word any more. Row layout (v2): reasons are field 12.
const DATA_WORDS = { 'age-unknown': 'age missing', 'age-low-confidence': 'age low-confidence', 'change-unknown': '7-day change missing', 'extreme-7d-move': 'big 7-day move' };
let badExtreme = 0, badLabel = 0, badShare = 0;
const extPct = M.PARAMS.extremeMovePct;
for (const r of radar.rows) {
  const rs = r[12] ? r[12].split(',').filter(Boolean) : [];
  const expLabel = rs.length ? rs.map((x) => DATA_WORDS[x] || x).join(' + ') : 'complete';
  if (r[9] !== expLabel) badLabel++;
  if (r[4] !== null && Math.abs(r[4]) >= extPct && !(r[12] || '').includes('extreme-7d-move')) badExtreme++;
  if (!(typeof r[17] === 'number' && r[17] > 0 && r[17] < 1)) badShare++;
}
check('extreme 7-day move (>=' + extPct + '%) carries the reason (A2)', badExtreme === 0, badExtreme + ' missing');
check('data-check label follows the reasons (V2-B1, no confidence word)', badLabel === 0, badLabel + ' bad');
check('share in (0,1) on every row', badShare === 0, badShare + ' bad');
// V8 Part B: the size curve fit is present and sane (slope below 1, 92 screened tokens),
// the live proof numbers beat the flat baseline, and the printed range is honest.
const fit = radar.fit, loo = radar.loo, wf = radar.wfCov;
check('size-curve fit present (a, b, n=92)', fit && typeof fit.a === 'number' && typeof fit.b === 'number' && fit.n === 92, fit ? `a=${fit.a.toFixed(2)} b=${fit.b.toFixed(2)} n=${fit.n}` : 'missing');
check('size-curve slope below 1 (sublinear)', fit && fit.b > 0 && fit.b < 1, fit ? 'b=' + fit.b.toFixed(4) : 'missing');
check('size curve beats the flat median (LOO m2 < m1)', loo && loo.m2 < loo.m1, loo ? `m2=${loo.m2.toFixed(2)} m1=${loo.m1.toFixed(2)}` : 'missing');
check('printed 50% range covers 40-60% of later-listed tokens', wf && wf.cov50 >= 0.4 && wf.cov50 <= 0.6, wf ? (wf.cov50 * 100).toFixed(1) + '%' : 'missing');
check('fit tokens carried for the live refit (92 rows)', Array.isArray(radar.fitTokens) && radar.fitTokens.length === 92, String((radar.fitTokens || []).length));
// V2-B1 share model: the S3 logistic fit matches the audit (tools/v2b-share.mjs)
// within 0.01, the share population is 442, and the carried ladder crowns S3.
const sf = radar.shareFit, sl = radar.shareLadder;
const expBeta = [-0.8325, 0.6834, 0.2191, -1.5265];
const betaOk = sf && Array.isArray(sf.beta) && sf.beta.length === 4 && sf.beta.every((b, i) => Math.abs(b - expBeta[i]) < 0.01) && Math.abs(sf.medY - 1.59) < 0.01 && sf.stage === 3;
check('share fit matches the audit (beta, median years, stage 3)', betaOk, sf ? 'beta=[' + sf.beta.map((b) => b.toFixed(2)).join(',') + '] medY=' + sf.medY.toFixed(2) : 'missing');
check('share population carried for the live refit (442 rows)', Array.isArray(radar.shareTokens) && radar.shareTokens.length === 442, String((radar.shareTokens || []).length));
const ladderOk = sl && sl.winner === 3 && Array.isArray(sl.rows) && sl.rows.length === 6 && sl.rows[3].verdict === 'kept' && sl.rows[4].verdict === 'dropped' && sl.rows[5].verdict === 'not reached';
check('share ladder crowns S3 (kept), drops S4, S5 not reached', ladderOk, sl ? 'winner=S' + sl.winner : 'missing');
// V8 Part F: new blocks carried in data.js / app.js, checked against the snapshot.
// F1: recorded share quality (S3 audit values). F2: one plain sentence.
const sq = radar.shareQual;
check('F1 share quality carried (Brier 0.2093 CV, AUC 0.7231 CV)', sq && Math.abs(sq.cvBrier - 0.2093) < 0.001 && Math.abs(sq.cvAuc - 0.7231) < 0.001, sq ? 'brier=' + sq.cvBrier + ' auc=' + sq.cvAuc : 'missing');
check('F2 sentence names TVL, growth and time with no token', typeof radar.f2 === 'string' && radar.f2.includes('TVL') && radar.f2.includes('growth'), '');
// F3: exclusions — tokened protocols the screen removes, largest first.
const ex = radar.excl;
let exOk = ex && ex.total === 172 && ex.counts.category === 105 && ex.counts.word === 2 && ex.counts.exchange === 0 && ex.counts.version === 65 && Array.isArray(ex.rows) && ex.rows.length === 12;
if (exOk) for (let i = 1; i < ex.rows.length; i++) if (ex.rows[i][2] > ex.rows[i - 1][2]) exOk = false;
check('F3 exclusions: 172 tokened fail the screen, top 12 by TVL with reasons', exOk, ex ? ex.total + ' total, ' + ex.rows.length + ' shown' : 'missing');
// F4: ledger — every screened protocol in exactly one bucket, buckets sum to 758.
const led = radar.ledger || [];
const ledBuckets = {};
for (const L of led) ledBuckets[L[2]] = (ledBuckets[L[2]] || 0) + 1;
const ledSum = Object.values(ledBuckets).reduce((a, b) => a + b, 0);
check('F4 ledger: 758 rows, buckets sum to 758', led.length === 758 && ledSum === 758, led.length + ' rows, sum ' + ledSum + ': ' + Object.entries(ledBuckets).map(([k, v]) => v + ' ' + k).join(', '));
check('F4 ledger buckets: 128 valid cap / 288 no cap / 128 category / 40 watchlist / 173 below floor / 0 held out / 1 duplicate', ledBuckets['token trades · valid cap'] === 128 && ledBuckets['token trades · no usable cap'] === 288 && ledBuckets['removed by screen · category'] === 128 && ledBuckets['ranked · watchlist'] === 40 && ledBuckets['ranked · below floor'] === 173 && ledBuckets['family duplicate excluded'] === 1 && (ledBuckets['held out'] || 0) === 0, Object.entries(ledBuckets).map(([k, v]) => v + ' ' + k).join(', '));
// F5: default-change disclosure on the page + in the judge note.
const judgeMd = readFileSync(join(out1, 'dashboard', '00-for-the-judge.md'), 'utf8');
check('F5 default change disclosed on the page and in the judge note', dataJs.includes('$500 → $2,000') && judgeMd.includes('V8 changed the default ticket $500 → $2,000'), '');
// F6/F7/F9/F10/F11: the controls and renderers exist in app.js; F13 in the stylesheet.
check('F6 sliders wired (drop + horizon range inputs, live input)', appSrc.includes('sc-drop-r') && appSrc.includes('sc-weeks-r') && appSrc.includes("addEventListener('input'"), '');
check('F7 plan columns: When / What / Assumed cost / Assumed time / Transactions', appSrc.includes("'When', 'What', 'Assumed cost', 'Assumed time', 'Transactions'"), '');
check('F9 why-not-FARM names the hurdle and the flip', appSrc.includes('fails ') && appSrc.includes('flips to FARM at'), '');
// F8: rank ranges from 200 seeded bootstrap refits, each containing its rank.
const rr = radar.rankRange || [];
let rrOk = rr.length === 213;
if (rrOk) for (let i = 0; i < 213; i++) if (!(rr[i][0] <= i + 1 && i + 1 <= rr[i][1] && rr[i][0] <= rr[i][1])) rrOk = false;
check('F8 rank ranges: 213 rows, each contains its rank', rrOk, rr.length + ' rows');
check('F10 basket planner present (inputs + greedy button)', dataJs.includes('Basket planner') && appSrc.includes('bk-go') && appSrc.includes('planBasket'), '');
check('F11 calibration chart present (live render)', dataJs.includes('calib') && appSrc.includes('renderCalib'), '');
check('F12 placebo row + AUC columns in the ladders', radar.recordedLadder && radar.recordedLadder.rec.MP && Math.abs(radar.recordedLadder.rec.MP[0] - 3.5648) < 0.001 && radar.recordedLadder.suf.length === 8 && sl.rows.every((r) => typeof r.aucCv === 'number' && r.aucCv > 0 && r.aucCv < 1), '');
check('F13 header band + card style in the stylesheet', dataJs.includes('header{background:') && dataJs.includes('border-bottom:2px solid'), '');
check('V9 Axis 3: half-share stress + net-zero trio in the detail view', dataJs.includes('Half-share stress (share × 0.5)') && dataJs.includes('Net-zero: ticket') && appSrc.includes('Math.round(a[18] / 2)'), '');
check('V9 Axis 4: pins (max 4, side-by-side compare) + trades/ledger sorts', appSrc.includes('data-pin') && appSrc.includes('Pinned rows') && appSrc.includes('renderPins') && appSrc.includes('data-k') && dataJs.includes('data-k='), '');
const dashFiles = readdirSync(join(out1, 'dashboard')).sort();
let hasHttp = false;
for (const f of dashFiles) {
  const t = readFileSync(join(out1, 'dashboard', f), 'utf8');
  if (/https?:\/\//.test(t)) hasHttp = true;
}
check('no http(s):// in dashboard files', !hasHttp, dashFiles.join(', '));
const dossier = JSON.parse(readFileSync(join(out1, 'dossier.json'), 'utf8'));
const textBytes = Buffer.byteLength(dossier.text, 'utf8');
const cut = dossier.text.includes('[Cut at') || dossier.text.includes('lines not shown');
check('dossier text <= 65,236 (D49: target 64,900, ceiling 65,236, margin >= 300 to the cap)', textBytes <= 65236, textBytes + ' bytes, margin ' + (65536 - textBytes) + (textBytes <= 64900 ? ', within the 64,900 target' : ', over the 64,900 target'));
check('no file truncated from dossier text ("left out" line)', !cut, cut ? 'TRUNCATED' : 'whole');
const dossierBytes = statSync(join(out1, 'dossier.json')).size;
check('dossier.json <= 1.5 MiB', dossierBytes <= 1572864, dossierBytes + ' bytes');
check('dossier has 3 screenshots', Array.isArray(dossier.images) && dossier.images.length === 3, (dossier.images || []).length + ' images');

// 6. Output modes (files 0644, dirs 0755) — read from the fresh output dir.
let modeBad = [];
function walkModes(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    const want = st.isDirectory() ? 0o755 : 0o644;
    if ((st.mode & 0o777) !== want) modeBad.push(name + ' ' + (st.mode & 0o777).toString(8));
    if (st.isDirectory()) walkModes(path);
  }
}
walkModes(out1);
check('output files 0644, dirs 0755', modeBad.length === 0, modeBad.slice(0, 5).join(', ') || 'all ok');

const fails = results.filter((r) => !r.ok).length;
console.log(`\ncheck.mjs: ${results.length - fails}/${results.length} passed; runs took ${times.join(' / ')}; dossier text ${textBytes} bytes (margin ${65536 - textBytes}).`);
process.exit(fails ? 1 : 0);
