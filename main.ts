// Token Launch Radar — entry program (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>),
// scores every records-no-token protocol with the model in dashboard/model.js
// (the SAME file the page loads, so the board and the code agree), writes the
// ranked board to /output/board.json and the page data to /output/data.js, copies
// this repository's dashboard/ and screenshots/ to /output, and writes
// /output/dossier.json last with the vendored make.fun library.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { farmSteps } from './tools/playbooks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', process.env.MAKEFUN_INPUT_DIR ?? '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
if (!snapshot || !Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist) || typeof snapshot.as_of !== 'string') {
  process.stderr.write('token radar: snapshot is not the expected shape (protocols, watchlist, as_of)\n');
  process.exit(2);
}

// One source of truth: the model file the page executes. It is a classic script
// (no import/export); importing it runs it and sets globalThis.RadarModel.
await import(new URL('./dashboard/model.js', import.meta.url));
const RadarModel = globalThis.RadarModel;
if (!RadarModel || typeof RadarModel.buildBoard !== 'function') {
  process.stderr.write('token radar: dashboard/model.js did not provide globalThis.RadarModel.buildBoard\n');
  process.exit(2);
}

const { rows, radar, stats } = RadarModel.buildBoard(snapshot, { stepsFn: farmSteps });

// Internal validation mirroring the gate, before anything is written.
function fail(msg) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${msg}\n`);
  process.exit(1);
}
const slugs = new Set(snapshot.protocols.map((p) => p.slug));
const watch = new Set(snapshot.watchlist);
if (rows.length < 100 || rows.length > 4000) fail(`board has ${rows.length} rows, need 100 to 4000`);
const seen = new Set();
let outside = 0, prev = Infinity;
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  if (!slugs.has(r.slug)) fail(`row slug ${r.slug} is not in the snapshot`);
  if (seen.has(r.slug)) fail(`row slug ${r.slug} appears twice`);
  seen.add(r.slug);
  if (!r.name || typeof r.name !== 'string') fail(`row ${r.slug} has no name`);
  if (r.rank !== i + 1) fail(`row ${r.slug} has rank ${r.rank}, expected ${i + 1}`);
  if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100000000000000) fail(`row ${r.slug} has a bad implied value`);
  if (r.implied_value_usd > prev) fail(`implied value rises at rank ${r.rank}`);
  prev = r.implied_value_usd;
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`row ${r.slug} has ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 0} farm steps`);
  for (const s of r.farm_steps) {
    const t = typeof s === 'string' ? s.trim() : '';
    if (t.length < 20 || t.length > 600) fail(`row ${r.slug} has a farm step of ${t.length} characters`);
  }
  if (!watch.has(r.slug)) outside++;
}
for (const w of watch) if (!seen.has(w)) fail(`watchlist slug ${w} is missing from the board`);
if (outside < 60) fail(`only ${outside} rows outside the watchlist, need at least 60`);
if (rows.length > 1 && rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd)) fail('all implied values are equal');

const { buildDossier } = await import('./vendor/makefun-board.ts');

// Output names and modes follow the rules: files 0644, directories 0755.
// The shell umask here is not 022, so every write is chmodded explicitly;
// /output itself is never chmodded.
function writeOut(path, data) {
  writeFileSync(path, data);
  chmodSync(path, 0o644);
}
mkdirSync(out, { recursive: true });
writeOut(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeOut(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

function copyFiles(from, to) {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  const copied = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    chmodSync(join(to, name), 0o644);
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

writeOut(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${rows.length} rows scored (${outside} outside the watchlist, ${radar.counts.tokSet} tokened set aside, ${radar.counts.heldOut} held out)\n` +
    `token radar: top implied value ${stats.topImplied}, fallback age ${stats.fallbackAge} days\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
