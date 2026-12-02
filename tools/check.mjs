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
check('row count exactly 178 (D3 revised: 20 held out)', rows.length === 178, String(rows.length));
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

// 4a2. Fee budget (A1/A5) and liquidity caveat (A2) in every plan.
import { FEE_TX, familyOf } from './playbooks.mjs';
await import(join(repo, 'dashboard', 'model.js'));
const M = globalThis.RadarModel;
const catBySlug = {};
for (const p of snapshot.protocols) catBySlug[p.slug] = p.category;
let badFee = 0, badCaveat = 0;
for (const r of rows) {
  const s1 = r.farm_steps[0], s6 = r.farm_steps[5];
  // A5: the expected count and parts come from the playbooks' own FEE_TX table
  // (approvals + actions + one exit per position opened, per family).
  const exp = FEE_TX[familyOf(catBySlug[r.slug])];
  const fm = s6.match(/Fee budget \(assumption\): (?:tier [ABC] on [^,]+|the fee tier of [^,]+, so the highest tier is used), \$([\d.]+)[–-]\$([\d.]+) per transaction, (\d+) transactions \(([^)]*)\), \$([\d.]+)[–-]\$([\d.]+) total\./);
  if (!s6.includes('Fee budget (assumption)') || !fm || +fm[3] !== exp.n || fm[4] !== exp.parts ||
    Math.abs(+fm[5] - +fm[1] * exp.n) > 0.005 || Math.abs(+fm[6] - +fm[2] * exp.n) > 0.005) badFee++;
  // A2: wherever the fee tier chose the chain, the step must carry the caveat.
  if (s1.includes('cheapest-fee chain among its') && !s1.includes('no per-chain TVL')) badCaveat++;
}
check('fee budget in every plan (A5: approvals + actions + exit, labelled assumption)', badFee === 0, badFee + ' bad');
check('liquidity caveat wherever the fee tier chose the chain', badCaveat === 0, badCaveat + ' missing');
const dataJs = readFileSync(join(out1, 'data.js'), 'utf8');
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
const radar = JSON.parse(dataJs.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const heldActual = (radar.heldOut || []).map((h) => h[0]).sort();
const heldOnBoard = heldActual.filter((s) => seen.has(s)).length;
check('held-out list is exactly the 20 rule rows', JSON.stringify(heldExpected) === JSON.stringify(heldActual) && heldActual.length === 20, heldActual.length + ' rows, expected ' + heldExpected.length);
check('no held-out slug appears on the board', heldOnBoard === 0, heldOnBoard + ' on board');
check('no board row is above the floor, records no token and off the watchlist', rows.every((r) => { const p = snapshot.protocols.find((x) => x.slug === r.slug); return !(p.tvl_usd >= snapshot.floor_usd && !watch.has(r.slug)); }), '');
// 4b. Assumption labelling (D7): any step with a dollar figure, a minute count or a
// week count must label it an assumption; snapshot figures (TVL, % change, age) are data.
let badAssumption = 0;
for (const r of rows) {
  for (const s of r.farm_steps) {
    if ((/\$[\d,]/.test(s) || /minute|week/i.test(s)) && !/assumption/i.test(s)) badAssumption++;
  }
}
check('every cost/time/capital figure labelled (assumption)', badAssumption === 0, badAssumption + ' unlabelled');
// 4c. Wording audit (D8) across the whole dashboard source.
const dashSrc = ['index.html', 'app.js', 'app.css', 'model.js'].map((f) => readFileSync(join(repo, 'dashboard', f), 'utf8')).join('\n');
const banned = ['has no token', 'will launch', 'will issue', 'expected return', 'guaranteed', 'airdrop'];
const foundBanned = banned.filter((b) => dashSrc.toLowerCase().includes(b));
check('wording audit: no banned phrasing in dashboard source', foundBanned.length === 0, foundBanned.join(', ') || 'clean');
check('wording audit: no "every number" claim (A1: some cells are recorded)', !/every number/i.test(dashSrc), '');
check('wording audit: "records no token" used, NFA line present', dashSrc.includes('records no token') && dashSrc.includes('Not financial advice'), '');
// 4d. Disclosures (D6): both rows disclosed, outside the value path (object in app.js).
const discOk = appSrc.includes("'bittensor-dtao'") && appSrc.includes("'usdd'") && appSrc.includes('already trades') && appSrc.includes('never feed the valuation');
check('disclosures for dTAO and USDD present, outside the value path', discOk, '');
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
// V2 model: the size curve fit is present and sane (slope below 1, 128 tokens),
// the live proof numbers beat the flat baseline, and the printed range is honest.
const fit = radar.fit, loo = radar.loo, wf = radar.wfCov;
check('size-curve fit present (a, b, n=128)', fit && typeof fit.a === 'number' && typeof fit.b === 'number' && fit.n === 128, fit ? `a=${fit.a.toFixed(2)} b=${fit.b.toFixed(2)} n=${fit.n}` : 'missing');
check('size-curve slope below 1 (sublinear)', fit && fit.b > 0 && fit.b < 1, fit ? 'b=' + fit.b.toFixed(4) : 'missing');
check('size curve beats the flat median (LOO m2 < m1)', loo && loo.m2 < loo.m1, loo ? `m2=${loo.m2.toFixed(2)} m1=${loo.m1.toFixed(2)}` : 'missing');
check('printed 50% range covers 40-60% of later-listed tokens', wf && wf.cov50 >= 0.4 && wf.cov50 <= 0.6, wf ? (wf.cov50 * 100).toFixed(1) + '%' : 'missing');
check('fit tokens carried for the live refit (128 rows)', Array.isArray(radar.fitTokens) && radar.fitTokens.length === 128, String((radar.fitTokens || []).length));
// V2-B1 share model: the S3 logistic fit matches the audit (tools/v2b-share.mjs)
// within 0.01, the share population is 442, and the carried ladder crowns S3.
const sf = radar.shareFit, sl = radar.shareLadder;
const expBeta = [-0.8325, 0.6834, 0.2191, -1.5265];
const betaOk = sf && Array.isArray(sf.beta) && sf.beta.length === 4 && sf.beta.every((b, i) => Math.abs(b - expBeta[i]) < 0.01) && Math.abs(sf.medY - 1.59) < 0.01 && sf.stage === 3;
check('share fit matches the audit (beta, median years, stage 3)', betaOk, sf ? 'beta=[' + sf.beta.map((b) => b.toFixed(2)).join(',') + '] medY=' + sf.medY.toFixed(2) : 'missing');
check('share population carried for the live refit (442 rows)', Array.isArray(radar.shareTokens) && radar.shareTokens.length === 442, String((radar.shareTokens || []).length));
const ladderOk = sl && sl.winner === 3 && Array.isArray(sl.rows) && sl.rows.length === 6 && sl.rows[3].verdict === 'kept' && sl.rows[4].verdict === 'dropped' && sl.rows[5].verdict === 'not reached';
check('share ladder crowns S3 (kept), drops S4, S5 not reached', ladderOk, sl ? 'winner=S' + sl.winner : 'missing');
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
check('dossier text <= 64,000 (Phase V2-B1 budget D16, margin >= 1,500 over the cap)', textBytes <= 64000, textBytes + ' bytes, margin ' + (65536 - textBytes));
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
