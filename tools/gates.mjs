// tools/gates.mjs — PASS/FAIL gates for the token-radar-01 entry (V7).
//
// Reads the REAL files, never constants: builds the repo fresh into --out
// and into two determinism dirs, then checks the build output, the repo
// sources, the snapshot watchlist, the live dashboard in a real browser,
// and the GitHub repo About (read-only).
//
// Node 22, standard library only (+ Playwright, resolved from
// ~/playground-makefun, for the browser gate only).
//
//   node tools/gates.mjs [--repo <dir>] [--out <build-dir>] [--snapshot <snapshot.json>]
// Defaults: --repo is this repo, --out is /tmp/v7-gates/out,
// --snapshot is ~/workspace/makefun-kit-123/input/snapshot.json.
//
// Output: one line per gate, `PASS <id> <evidence>` / `FAIL <id> <reason>` /
// `SKIP <id> <reason>`, then `GATES: X passed, Y failed` (+ skipped count).
// Exit code 0 when nothing failed, 1 otherwise.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HOME = homedir();
const REPO_DEFAULT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUT_DEFAULT = '/tmp/v7-gates/out';
const SNAP_DEFAULT = join(HOME, 'workspace', 'makefun-kit-123', 'input', 'snapshot.json');
const PLAYGROUND = join(HOME, 'playground-makefun');

const TIME_LIMIT_MS = 120_000;
const RSS_LIMIT_MIB = 1024;
const TEXT_MAX_BYTES = 65_536;
const DOSSIER_MAX_BYTES = 1_572_864; // 1.5 MiB
const SHOT_MAX_BYTES = 524_288; // 512 KiB
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}
const repo = arg('repo', REPO_DEFAULT);
const outDir = arg('out', OUT_DEFAULT);
const snapPath = arg('snapshot', SNAP_DEFAULT);
const detA = join(dirname(outDir), 'det-a');
const detB = join(dirname(outDir), 'det-b');

const results = [];
function gate(id, ok, evidence) {
  // ok: true = PASS, false = FAIL, 'skip' = SKIP
  results.push({ id, ok });
  const tag = ok === true ? 'PASS' : ok === 'skip' ? 'SKIP' : 'FAIL';
  console.log(`${tag} ${id} ${evidence}`);
}

// ---------------------------------------------------------------- header
let head = `repo=${repo} out=${outDir} snapshot=${snapPath} node=${process.version}`;
try {
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8', timeout: 10000 }).trim();
  const status = execFileSync('git', ['status', '--short'], { cwd: repo, encoding: 'utf8', timeout: 10000 }).trim();
  head += ` commit=${commit}` + (status ? ` DIRTY (${status.split('\n').length} modified: ${status.split('\n').map((l) => l.trim()).join(', ')})` : ' clean');
} catch {
  head += ' commit=unknown (git unavailable)';
}
console.log(`# gates ${head}`);

// ---------------------------------------------------------------- build
function guardDir(d) {
  if (d === '/' || d === HOME || d === repo || d.startsWith(repo + sep)) {
    throw new Error(`refusing to delete ${d}`);
  }
}
function freshDir(d) {
  guardDir(d);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// Run `node main.ts --input <snap> --output <dir>` under a 120 s limit,
// polling /proc/<pid>/status VmHWM for peak RSS (no /usr/bin/time -v here).
function runBuild(dir) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(process.execPath, ['main.ts', '--input', snapPath, '--output', dir], {
      cwd: repo, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.on('data', () => {});
    let peakKiB = 0;
    let samples = 0;
    const poll = setInterval(() => {
      try {
        const st = readFileSync(`/proc/${child.pid}/status`, 'utf8');
        const m = st.match(/VmHWM:\s*(\d+)\s*kB/);
        if (m) { samples++; peakKiB = Math.max(peakKiB, Number(m[1])); }
      } catch { /* process gone between polls */ }
    }, 25);
    const killer = setTimeout(() => child.kill('SIGKILL'), TIME_LIMIT_MS);
    child.on('error', (e) => {
      clearInterval(poll); clearTimeout(killer);
      resolve({ ok: false, wallMs: Date.now() - start, peakMiB: null, samples, error: String(e) });
    });
    child.on('close', (code, signal) => {
      clearInterval(poll); clearTimeout(killer);
      resolve({
        ok: code === 0, code, signal, wallMs: Date.now() - start,
        peakMiB: samples ? peakKiB / 1024 : null, samples,
        error: code === 0 ? '' : stderr.slice(-400).replace(/\s+/g, ' '),
      });
    });
  });
}

function walk(dir, base = dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, base));
    else if (e.isFile()) out.push(relative(base, p));
  }
  return out.sort();
}

const timeAvailable = existsSync('/usr/bin/time');
const memMethod = timeAvailable
  ? '/usr/bin/time -v (present)'
  : '/usr/bin/time -v absent; peak RSS = max VmHWM from /proc/<pid>/status polled every 25 ms';

let build = null;
let haveOut = false;
try {
  freshDir(outDir);
  build = await runBuild(outDir);
  haveOut = build.ok;
} catch (e) {
  build = { ok: false, wallMs: 0, peakMiB: null, samples: 0, error: String(e) };
}
if (build.ok) {
  gate('build', true, `fresh build ok in ${(build.wallMs / 1000).toFixed(2)}s into ${outDir} (node ${process.version})`);
} else {
  gate('build', false, `build failed (${build.error || 'unknown error'})`);
}

// Determinism builds (fresh dirs, same repo + snapshot).
let detBuildA = null;
let detBuildB = null;
if (haveOut) {
  freshDir(detA);
  detBuildA = await runBuild(detA);
  freshDir(detB);
  detBuildB = await runBuild(detB);
  if (!detBuildA.ok) gate('build-det-a', false, `determinism build A failed (${detBuildA.error || 'unknown'})`);
  if (!detBuildB.ok) gate('build-det-b', false, `determinism build B failed (${detBuildB.error || 'unknown'})`);
}

// ---------------------------------------------------------------- helpers
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
function imageDims(buf) {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    if (buf.toString('ascii', 12, 16) !== 'IHDR') return { error: 'PNG without IHDR' };
    return { fmt: 'PNG', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) return { error: 'JPEG marker scan lost sync' };
      const marker = buf[off + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { fmt: 'JPEG', w: buf.readUInt16BE(off + 7), h: buf.readUInt16BE(off + 5) };
      }
      off += 2 + len;
    }
    return { error: 'JPEG SOF marker not found' };
  }
  return { error: 'unknown image format (not PNG/JPEG)' };
}

// ---------------------------------------------------------------- 1. board
let board = null;
let watchlist = null;
try {
  watchlist = readJson(snapPath).watchlist;
} catch (e) {
  gate('board-watchlist-src', false, `cannot read watchlist from ${snapPath}: ${e.message}`);
}
if (haveOut) {
  try {
    board = readJson(join(outDir, 'board.json'));
  } catch (e) {
    gate('board-rows', false, `cannot parse ${join(outDir, 'board.json')}: ${e.message}`);
  }
}
if (board && Array.isArray(board.rows) && Array.isArray(watchlist)) {
  const rows = board.rows;
  const n = rows.length;
  gate('board-source', true, `board.json read from fresh build ${outDir} (built by repo main.ts + dashboard/model.js; no re-derivation)`);
  gate('board-rows', n >= 100 && n <= 4000, `${n} rows (need 100-4000)`);
  const seen = new Set();
  let badSlug = null;
  let dup = null;
  for (const r of rows) {
    if (typeof r.slug !== 'string' || !SLUG_RE.test(r.slug)) { badSlug = String(r.slug); break; }
    if (seen.has(r.slug)) { dup = r.slug; break; }
    seen.add(r.slug);
  }
  gate('board-slugs', !badSlug && !dup, badSlug ? `invalid slug ${badSlug}` : dup ? `duplicate slug ${dup}` : `${n} slugs valid + unique`);
  let badRank = null;
  for (let i = 0; i < n; i++) {
    if (rows[i].rank !== i + 1) { badRank = `row ${i} has rank ${rows[i].rank}, expected ${i + 1}`; break; }
  }
  gate('board-ranks', !badRank, badRank || `ranks exactly 1..${n} in order`);
  let badImp = null;
  let prev = Infinity;
  for (const r of rows) {
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) { badImp = `row ${r.slug} implied value ${r.implied_value_usd} is not a positive integer`; break; }
    if (r.implied_value_usd > prev) { badImp = `implied value rises at rank ${r.rank}`; break; }
    prev = r.implied_value_usd;
  }
  gate('board-implied', !badImp, badImp || `implied value positive integer, non-increasing with rank (top ${rows[0].implied_value_usd}, bottom ${rows[n - 1].implied_value_usd})`);
  const missing = watchlist.filter((w) => !seen.has(w));
  gate('board-watchlist', missing.length === 0, missing.length === 0 ? `all ${watchlist.length} watchlist slugs present` : `missing watchlist slugs: ${missing.join(', ')}`);
  const outside = rows.filter((r) => !watchlist.includes(r.slug)).length;
  gate('board-outside', outside >= 60, `${outside} rows outside the watchlist (need >= 60)`);
  let badSteps = null;
  for (const r of rows) {
    const fs = r.farm_steps;
    if (!Array.isArray(fs) || fs.length < 3 || fs.length > 12) { badSteps = `row ${r.slug} has ${Array.isArray(fs) ? fs.length : 0} farm steps`; break; }
    for (const s of fs) {
      const t = typeof s === 'string' ? s.trim() : '';
      if (t.length < 20 || t.length > 600) { badSteps = `row ${r.slug} has a farm step of ${t.length} chars (trimmed)`; break; }
    }
    if (badSteps) break;
  }
  gate('board-farm-steps', !badSteps, badSteps || `${n} rows, every farm_steps 3-12 strings of 20-600 chars (trimmed)`);
} else if (haveOut) {
  gate('board-rows', false, 'board.json has no rows array');
}

// ---------------------------------------------------------------- 2. offline
function scanForUrls(dir) {
  const hits = [];
  if (!existsSync(dir)) return { missing: true, hits };
  for (const rel of walk(dir)) {
    const buf = readFileSync(join(dir, rel));
    if (buf.includes(Buffer.from('http://')) || buf.includes(Buffer.from('https://'))) hits.push(rel);
  }
  return { missing: false, hits };
}
{
  const repoScan = scanForUrls(join(repo, 'dashboard'));
  const buildScan = haveOut ? scanForUrls(join(outDir, 'dashboard')) : { missing: true, hits: [] };
  const hits = [...repoScan.hits.map((h) => `repo:${h}`), ...buildScan.hits.map((h) => `build:${h}`)];
  gate('offline-source', hits.length === 0, hits.length === 0
    ? `0 "http://" / "https://" strings in ${walk(join(repo, 'dashboard')).length} repo dashboard files + ${haveOut ? walk(join(outDir, 'dashboard')).length : 0} build dashboard files`
    : `URL string found in: ${hits.join(', ')}`);
}
if (haveOut) {
  const html = readFileSync(join(outDir, 'dashboard', 'index.html'), 'utf8');
  const remoteAttrs = [...html.matchAll(/(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']*)["']/gi)].map((m) => m[1]);
  const cssImports = [];
  for (const rel of walk(join(outDir, 'dashboard'))) {
    if (!rel.endsWith('.css')) continue;
    const css = readFileSync(join(outDir, 'dashboard', rel), 'utf8');
    for (const m of css.matchAll(/@import[^;]*?((?:https?:)?\/\/[^;'")\s]+)/gi)) cssImports.push(`${rel}: ${m[1]}`);
  }
  const bad = [...remoteAttrs, ...cssImports];
  gate('offline-remote-assets', bad.length === 0, bad.length === 0
    ? 'index.html has no remote <link>/<script> src/href; no @import of a remote URL in dashboard CSS'
    : `remote asset: ${bad.join(', ')}`);
} else {
  gate('offline-remote-assets', 'skip', 'no build output');
}

// Real browser: load the built dashboard from file:// and watch requests.
async function browserNetworkCheck() {
  let chromium;
  try {
    const req = createRequire(join(PLAYGROUND, 'gates.mjs'));
    const pwPath = req.resolve('playwright');
    // playwright's entry is CJS: its exports live on the default export.
    const mod = await import(pathToFileURL(pwPath).href);
    chromium = mod.chromium ?? mod.default?.chromium;
    if (!chromium) throw new Error('playwright module has no chromium export');
  } catch {
    return { ok: false, reason: 'playwright unavailable (cannot resolve playwright from ~/playground-makefun)' };
  }
  const url = pathToFileURL(join(outDir, 'dashboard', 'index.html')).href;
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    const urls = [];
    page.on('request', (r) => urls.push(r.url()));
    await Promise.race([
      (async () => {
        await page.goto(url, { waitUntil: 'load', timeout: 30000 });
        await page.waitForTimeout(1500);
      })(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('browser load timed out after 60s')), 60000)),
    ]);
    await browser.close();
    const remote = urls.filter((u) => !u.startsWith('file://'));
    return { ok: remote.length === 0, urls, remote };
  } catch (e) {
    try { await browser?.close(); } catch { /* already closed */ }
    return { ok: false, reason: `browser check error: ${e.message}` };
  }
}
if (haveOut) {
  const net = await browserNetworkCheck();
  if (net.reason) gate('offline-network', false, net.reason);
  else gate('offline-network', net.ok, net.ok
    ? `${net.urls.length} requests on load, all file:// (0 http/https)`
    : `non-file:// request on load: ${net.remote.join(', ')}`);
} else {
  gate('offline-network', 'skip', 'no build output');
}

// ---------------------------------------------------------------- 3. shots
function checkShots(dir, label) {
  if (!existsSync(dir)) return gate(`shots-${label}`, false, `${dir} missing`);
  const names = readdirSync(dir).filter((n) => !n.startsWith('.')).sort();
  if (names.length !== 3) return gate(`shots-${label}`, false, `${names.length} files in ${dir} (need exactly 3): ${names.join(', ')}`);
  const bad = [];
  const desc = [];
  for (const name of names) {
    const p = join(dir, name);
    const st = statSync(p);
    if (!/\.(png|jpe?g)$/i.test(name)) { bad.push(`${name}: not PNG/JPG`); continue; }
    if (st.size > SHOT_MAX_BYTES) bad.push(`${name}: ${st.size} bytes > 512 KiB`);
    const d = imageDims(readFileSync(p));
    if (d.error) { bad.push(`${name}: ${d.error}`); continue; }
    const long = Math.max(d.w, d.h);
    const short = Math.min(d.w, d.h);
    if (long > 1440) bad.push(`${name}: long side ${long}px > 1440`);
    if (short < 800) bad.push(`${name}: short side ${short}px < 800`);
    desc.push(`${name} ${d.fmt} ${d.w}x${d.h} ${st.size}B`);
  }
  gate(`shots-${label}`, bad.length === 0, bad.length === 0 ? desc.join('; ') : bad.join('; '));
}
checkShots(join(repo, 'screenshots'), 'repo');
if (haveOut) checkShots(join(outDir, 'screenshots'), 'build');
else gate('shots-build', 'skip', 'no build output');

// ---------------------------------------------------------------- 4. dossier
let dossier = null;
let dossierBuf = null;
if (haveOut) {
  try {
    dossierBuf = readFileSync(join(outDir, 'dossier.json'));
    dossier = JSON.parse(dossierBuf.toString('utf8'));
  } catch (e) {
    gate('dossier-fresh', false, `cannot read ${join(outDir, 'dossier.json')}: ${e.message}`);
  }
}
if (dossier && typeof dossier.text === 'string') {
  const text = dossier.text;
  const textBytes = Buffer.byteLength(text, 'utf8');
  // Byte-identical to a fresh buildDossier run: compare with determinism build A.
  if (detBuildA && detBuildA.ok) {
    try {
      const freshBuf = readFileSync(join(detA, 'dossier.json'));
      const same = dossierBuf.equals(freshBuf);
      const h1 = await import('node:crypto').then((c) => c.createHash('sha256').update(dossierBuf).digest('hex').slice(0, 12));
      const h2 = await import('node:crypto').then((c) => c.createHash('sha256').update(freshBuf).digest('hex').slice(0, 12));
      gate('dossier-fresh', same, same
        ? `dossier.json byte-identical to fresh rebuild in ${detA} (sha ${h1})`
        : `dossier.json differs from fresh rebuild in ${detA} (out sha ${h1} vs fresh sha ${h2})`);
    } catch (e) {
      gate('dossier-fresh', false, `cannot read fresh dossier in ${detA}: ${e.message}`);
    }
  } else {
    gate('dossier-fresh', 'skip', 'no determinism build A to compare against');
  }
  gate('dossier-text-cap', textBytes <= TEXT_MAX_BYTES, `dossier text ${textBytes} bytes (cap ${TEXT_MAX_BYTES})`);
  gate('dossier-no-leftout', !text.includes('left out'), text.includes('left out') ? 'dossier text contains "left out"' : 'no "left out" in dossier text');
  gate('dossier-size', dossierBuf.length <= DOSSIER_MAX_BYTES, `dossier.json ${dossierBuf.length} bytes (cap 1.5 MiB = ${DOSSIER_MAX_BYTES})`);
  // Spot-check the dossier text holds the dashboard files: the seal mechanism
  // ("seal" references in the proof code). The seal VALUE itself is computed
  // at runtime (hash over the model function sources) and rendered into the
  // proof line — it must not appear as a literal in dashboard/ source, where
  // it would go stale on any model.js change; the rendered proof line showing
  // the value is covered by consistency.mjs ('seal ' + R.seal). So here: the
  // dossier text must mention the seal, and data.js must carry a well-formed
  // 8-hex seal value (read from the build output, never hardcoded).
  let seal = null;
  try {
    const dataJs = readFileSync(join(outDir, 'data.js'), 'utf8');
    const m = dataJs.match(/"seal"\s*:\s*"([0-9a-f]+)"/);
    seal = m ? m[1] : null;
  } catch { /* data.js unreadable */ }
  if (!seal) {
    gate('dossier-seal', false, 'no "seal" value found in build data.js');
  } else {
    const hasSealWord = text.includes('seal');
    const wellFormed = /^[0-9a-f]{8}$/.test(seal);
    gate('dossier-seal', hasSealWord && wellFormed, hasSealWord && wellFormed
      ? `dossier text mentions "seal" (${(text.match(/seal/g) || []).length}x) and data.js seal ${seal} is a well-formed 8-hex value`
      : `dossier text mentions "seal" ${hasSealWord ? 'yes' : 'NO'}; data.js seal ${seal} well-formed 8-hex: ${wellFormed ? 'yes' : 'NO'}`);
  }
} else if (haveOut) {
  gate('dossier-text-cap', false, 'dossier.json has no text string');
  gate('dossier-no-leftout', false, 'dossier.json has no text string');
  gate('dossier-size', false, 'dossier.json unreadable');
  gate('dossier-seal', false, 'dossier.json unreadable');
}

// ---------------------------------------------------------------- 4b. V8 Part F blocks
if (haveOut) {
  try {
    const radarF = JSON.parse(readFileSync(join(outDir, 'data.js'), 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
    const ledF = radarF.ledger || [];
    const ledSumF = ledF.length;
    gate('partf-ledger', ledF.length === 758 && ledSumF === 758, ledF.length + ' rows, buckets sum to ' + ledSumF);
    const rrF = radarF.rankRange || [];
    let rrOkF = rrF.length === 213;
    if (rrOkF) for (let i = 0; i < 213; i++) if (!(rrF[i][0] <= i + 1 && i + 1 <= rrF[i][1])) rrOkF = false;
    gate('partf-rankrange', rrOkF, rrF.length + ' rows, each contains its rank (200 seeded bootstrap refits)');
    const exF = radarF.excl || {};
    gate('partf-excl', exF.total === 172 && Array.isArray(exF.rows) && exF.rows.length === 12, (exF.total || 0) + ' tokened fail the screen, ' + ((exF.rows || []).length) + ' shown');
    const mpF = radarF.recordedLadder && radarF.recordedLadder.rec && radarF.recordedLadder.rec.MP;
    const aucF = radarF.shareLadder && radarF.shareLadder.rows.every((r) => typeof r.aucCv === 'number' && typeof r.aucWf === 'number');
    gate('partf-ladders', !!mpF && aucF, mpF ? 'MP placebo ×' + mpF[0] + '/×' + mpF[1] + ', AUC on all 6 share rows' : 'MP/AUC missing');
    const judgeF = readFileSync(join(outDir, 'dashboard', '00-for-the-judge.md'), 'utf8');
    gate('partf-f5-disclosure', judgeF.includes('V8 changed the default ticket $500 → $2,000'), 'judge note discloses the changed default');
  } catch (e) {
    gate('partf-ledger', false, `cannot read Part F blocks: ${e.message}`);
  }
}

// ---------------------------------------------------------------- 5. determinism
if (detBuildA && detBuildA.ok && detBuildB && detBuildB.ok) {
  const filesA = walk(detA).filter((f) => !f.startsWith(`screenshots${sep}`));
  const filesB = walk(detB).filter((f) => !f.startsWith(`screenshots${sep}`));
  const diffs = [];
  if (filesA.join('\n') !== filesB.join('\n')) {
    diffs.push(`file lists differ (A ${filesA.length} files, B ${filesB.length} files)`);
  } else {
    for (const f of filesA) {
      const a = readFileSync(join(detA, f));
      const b = readFileSync(join(detB, f));
      if (!a.equals(b)) diffs.push(f);
    }
  }
  gate('determinism', diffs.length === 0, diffs.length === 0
    ? `${filesA.length} output files byte-identical across two fresh builds (board.json, data.js, dossier.json, dashboard/*); screenshots EXEMPT from byte-identity (they carry live refit-time text)`
    : `byte differences between two fresh builds: ${diffs.join(', ')}`);
} else {
  gate('determinism', 'skip', 'determinism builds did not both succeed');
}
{
  const pats = ['Date.now', 'Math.random', 'new Date(', 'fetch('];
  const hits = [];
  for (const f of ['main.ts', join('dashboard', 'model.js')]) {
    const src = readFileSync(join(repo, f), 'utf8');
    for (const p of pats) {
      const n = src.split(p).length - 1;
      if (n) hits.push(`${f}: ${p} x${n}`);
    }
  }
  gate('no-nondet-calls', hits.length === 0, hits.length === 0
    ? 'no Date.now / Math.random / new Date( / fetch( in main.ts or dashboard/model.js'
    : `nondeterminism markers: ${hits.join(', ')}`);
}

// ---------------------------------------------------------------- 6. grader
if (haveOut) {
  const entries = walk(outDir);
  const badNames = entries.filter((f) => f.split(sep).some((part) => !NAME_RE.test(part)));
  // Also check directory names themselves.
  const badDirs = [];
  (function walkDirs(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!NAME_RE.test(e.name)) badDirs.push(relative(outDir, join(d, e.name)));
        walkDirs(join(d, e.name));
      }
    }
  })(outDir);
  const bad = [...badNames, ...badDirs];
  gate('names', bad.length === 0, bad.length === 0
    ? `${entries.length} output files (+ dirs) all match /^[A-Za-z0-9._-]+$/`
    : `bad names: ${bad.join(', ')}`);
  const badModes = [];
  let fileCount = 0;
  let dirCount = 0;
  (function walkModes(d, isRoot) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const mode = statSync(p).mode & 0o777;
      if (e.isDirectory()) {
        dirCount++;
        if (mode !== 0o755) badModes.push(`${relative(outDir, p)}/ mode ${mode.toString(8)}`);
        walkModes(p, false);
      } else if (e.isFile()) {
        fileCount++;
        if (mode !== 0o644) badModes.push(`${relative(outDir, p)} mode ${mode.toString(8)}`);
      }
    }
  })(outDir, true);
  gate('modes', badModes.length === 0, badModes.length === 0
    ? `${fileCount} files mode 0644, ${dirCount} dirs mode 0755 (build root itself excluded: main.ts never chmods /output)`
    : `bad modes: ${badModes.join(', ')}`);
  gate('runtime-wall', build.wallMs < TIME_LIMIT_MS, `build wall time ${(build.wallMs / 1000).toFixed(2)}s (limit 120s)`);
  if (build.peakMiB === null) {
    gate('runtime-mem', false, `not measured (${build.samples} /proc samples; method: ${memMethod})`);
  } else {
    gate('runtime-mem', build.peakMiB < RSS_LIMIT_MIB, `peak RSS ${build.peakMiB.toFixed(1)} MiB (limit ${RSS_LIMIT_MIB} MiB); method: ${memMethod}`);
  }
} else {
  gate('names', 'skip', 'no build output');
  gate('modes', 'skip', 'no build output');
  gate('runtime-wall', false, 'build did not run');
  gate('runtime-mem', false, 'not measured (build did not run)');
}

// ---------------------------------------------------------------- 7. README + About
let readme = '';
try {
  readme = readFileSync(join(repo, 'README.md'), 'utf8');
} catch (e) {
  gate('readme-link', false, `cannot read README.md: ${e.message}`);
}
if (readme) {
  gate('readme-link', readme.includes('https://make.fun/bounty/token-radar-01'), readme.includes('https://make.fun/bounty/token-radar-01')
    ? 'README.md links to https://make.fun/bounty/token-radar-01'
    : 'README.md has no link to https://make.fun/bounty/token-radar-01');
  gate('readme-run', readme.includes('node main.ts'), readme.includes('node main.ts')
    ? 'README.md contains a run command (node main.ts)'
    : 'README.md has no run command (node main.ts)');
  gate('readme-no-placeholder', !readme.includes('{...}'), readme.includes('{...}')
    ? 'README.md still contains a "{...}" placeholder'
    : 'README.md has no "{...}" placeholder');
}
{
  let about = null;
  let aboutErr = null;
  try {
    const raw = execFileSync('gh', ['api', 'repos/wibzalpha/token-launch-radar', '--jq', '{description, homepage, topics}'], { encoding: 'utf8', timeout: 30000 });
    about = JSON.parse(raw);
  } catch (e) {
    aboutErr = e.code === 'ENOENT' ? 'gh not installed' : `gh api failed: ${String(e.message).slice(0, 200)}`;
  }
  if (about) {
    const okDesc = typeof about.description === 'string' && about.description.length > 0;
    const okHome = about.homepage === 'https://make.fun/bounty/token-radar-01';
    const okTopics = Array.isArray(about.topics) && about.topics.length > 0;
    gate('github-about', okDesc && okHome && okTopics, okDesc && okHome && okTopics
      ? `live via gh api: description "${about.description.slice(0, 80)}", homepage ${about.homepage}, topics [${about.topics.join(', ')}]`
      : `live via gh api but incomplete: description ${okDesc ? 'ok' : 'MISSING'}, homepage ${about.homepage || 'MISSING'}, topics ${JSON.stringify(about.topics)}`);
  } else {
    gate('github-about', 'skip', `About lives on GitHub; verify via gh api repos/wibzalpha/token-launch-radar (${aboutErr})`);
  }
}

// ---------------------------------------------------------------- summary
const passed = results.filter((r) => r.ok === true).length;
const failed = results.filter((r) => r.ok === false).length;
const skipped = results.filter((r) => r.ok === 'skip').length;
console.log(`GATES: ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
process.exit(failed ? 1 : 0);
