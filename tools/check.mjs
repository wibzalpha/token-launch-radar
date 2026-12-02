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
check('row count 100..4000', rows.length >= 100 && rows.length <= 4000, String(rows.length));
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
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) badSteps++;
  else for (const s of r.farm_steps) { const t = typeof s === 'string' ? s.trim() : ''; if (t.length < 20 || t.length > 600) badSteps++; }
}
check('every slug in snapshot, unique', badSlug === 0, badSlug + ' bad');
check('ranks exactly 1..N once each', !badRank);
check('implied value never rises as rank ascends', !badMono);
check('values not all equal', !allEqual);
check('implied values positive integers <= 1e14', badValue === 0, badValue + ' bad');
check('farm_steps 3..12 x 20..600 chars (trimmed)', badSteps === 0, badSteps + ' bad');
const covered = snapshot.watchlist.filter((w) => seen.has(w)).length;
const outside = rows.filter((r) => !watch.has(r.slug)).length;
check('watchlist coverage 40/40', covered === 40, covered + '/40');
check('at least 60 rows outside watchlist', outside >= 60, String(outside));

// 4b. Range invariant in data.js: low <= implied <= high for every row.
const dataJs = readFileSync(join(out1, 'data.js'), 'utf8');
const radar = JSON.parse(dataJs.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
let badRange = 0;
for (const r of radar.rows) {
  if (!(r[7] <= r[6] && r[6] <= r[8])) badRange++;
}
check('range contains the point estimate (low <= implied <= high)', badRange === 0, badRange + ' bad of ' + radar.rows.length);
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
check('dossier text fits 65,536 with >= 4,096 margin', textBytes <= 65536 - 4096, textBytes + ' bytes, margin ' + (65536 - textBytes));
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
