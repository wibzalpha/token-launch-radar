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
import { shareBoot } from './tools/share-boot.mjs';
import { TABLES } from './tools/playbook-data.mjs';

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

// Prose moved out of dashboard/ (byte budget, cut 8): the methodology
// paragraphs and the two D6 disclosures live here and travel in data.js;
// the page renders them. Formulas, the plan generator and net economics
// stay in dashboard/model.js.
const METHOD = [
  "<strong>Filter.</strong> Ranked only if it records no token (no gecko_id, no symbol) and passes the product screen: category not Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked BTC or CEX; name with no version marker and no whole word wrapped, staked or staking; name not starting with an exchange name. Above the $50M floor but off the sealed watchlist: held out, not valued.",
  "<strong>Valuation.</strong> Three numbers name the value, plainly, everywhere: \"Value if a token launches\", \"Share of comparables that record a token\", \"Implied value (value × share)\". Value if launches comes from a size curve on the 128 distinct tokens that trade: ln(value if launches) = a + b × ln(TVL/$100M), ordinary least squares (refitted live here). The slope is below 1, so a bigger TVL earns a smaller share of it. The range is the central 50% of the leave-one-out residuals of the value-if, multiplied by the share. The range carries the uncertainty; there is no confidence word next to it.",
  "<strong>Share.</strong> The share is a second model: logistic regression on the 442 protocols the product screen leaves in, from years listed, ln TVL and 7-day growth (refitted live). It asks a different question: the share of comparables that already record a token. Age and growth enter through this share: they predict token presence, not value. The implied value is the product: the cohort average — what a token is worth for protocols like this one, counting those that record no token as zero. It is the entry's own hypothetical claim. The rules say: \"This bounty asks what a token would be worth if the protocol's record stayed as it is, and what a reader should do to farm the protocol before or after it issues one; it does not predict whether or when a token is issued, and a board's implied value is the entry's own claim, never one make.fun makes.\" So the product is not a probability that this protocol issues a token, nor a forecast. Each detail view shows the share ± from 100 seeded bootstrap refits. Coverage was measured for the value-if-launched range only (stated 50%, actual 56% walk-forward; 80%: stated 80%, actual 77%); no coverage was measured for the product range itself, because the share multiplies the whole range.",
  "<strong>Data check.</strong> Each row carries a data-check label instead of a confidence word: complete, or its data gaps (age missing, age low-confidence, 7-day change missing, big 7-day move). Age uses listed_at against the snapshot date (the 2025-05-20 cohort is a bulk-onboarding date, so its age is low-confidence; the share model gives those rows the median years). A 7-day move of at least 50% counts as a data gap.",
  "<strong>Farm plans.</strong> Each plan comes from a playbook for the protocol's category plus the row's own numbers (chain, TVL, 7-day change, age). The generator lives in model.js; the page reads the finished plan from data.js. Snapshot figures carry an S tag; every dollar, minute and week figure not from the snapshot sits under an 'Assumed cost' or 'Assumed time' heading. Fee ranges are typical per-transaction figures, not measurements. The fee budget counts the transactions a reader really needs: approval, action, and one exit per position opened.",
  "<strong>Limits.</strong> The snapshot has no fees, per-chain TVL, parentProtocol, audits or TVL history beyond the 7-day change. The plans state gaps rather than inventing. The share is read from a cross-section, not a hazard: older protocols record tokens partly because tokens bring tracking and attention, and listed_at is a tracking date, not a launch date. Implied value is this entry's own hypothetical claim, not a prediction of whether or when a token is issued; no return is promised.",
  "<strong>Not financial advice.</strong> Verify the protocol's official URL yourself before connecting a wallet; beware phishing links and lookalike sites."
];
const DISCLOSURES = {
  "bittensor-dtao": "Bittensor’s TAO already trades, but this row records no token in the snapshot, so it is scored like every other row; the implied value is hypothetical for the row as recorded.",
  "usdd": "The USDD token already trades, but this row records no token in the snapshot, so it is scored like every other row; the implied value is hypothetical for the row as recorded."
};
// Share ladder: audit values (tools/v2b-share.mjs). Only this table's
// Brier/sign numbers are carried from the audit; each row's share is live.
// Moved from dashboard/model.js in V3 F1: it is recorded data, not code
// that produces a displayed number; the display code stays in dashboard/.
const SHARE_LADDER = { rows: [
  { stage: 0, cvBrier: 0.2493, wfBrier: 0.3523, sign: null, verdict: 'base' },
  { stage: 1, cvBrier: 0.2160, wfBrier: 0.2338, sign: 100, verdict: 'kept' },
  { stage: 2, cvBrier: 0.2123, wfBrier: 0.2255, sign: 100, verdict: 'kept' },
  { stage: 3, cvBrier: 0.2093, wfBrier: 0.2236, sign: 100, verdict: 'kept' },
  { stage: 4, cvBrier: 0.1993, wfBrier: 0.2274, sign: 100, verdict: 'dropped' },
  { stage: 5, cvBrier: 0.2003, wfBrier: 0.2267, sign: 68, verdict: 'not reached' } ],
  winner: 3, wfN: 192, wfTrain: 191 };
// Value ladder, recorded part (tools/v2-audit.mjs): M0 and M3-M6 LOO/WF errors.
// M1/M2 are live (model.js looStats + wfMed/wfCov). Moved from dashboard/app.js
// in V4 Part 0c: recorded data, not code; the display code stays in dashboard/.
const RECORDED_LADDER = { suf: ['v1 model', 'flat median', 'size curve', '+ category', '+ 7-day growth', '+ years listed', '+ chain count'],
  rec: { M0: [4.913, 5.0348], M3: [3.741, 3.082], M4: [3.880, 3.259], M5: [3.847, 20.160], M6: [3.895, 65.037] } };

const { rows, radar, stats } = RadarModel.buildBoard(snapshot, { stepsFn: RadarModel.farmSteps, bootFn: shareBoot, shareLadder: SHARE_LADDER, tables: TABLES });
radar.method = METHOD;
radar.disclosures = DISCLOSURES;
radar.tables = TABLES;
radar.recordedLadder = RECORDED_LADDER;
// Scenario defaults + board labels (moved from dashboard in V4 Part 0e:
// display data, not code; the page reads them from data.js).
const SCENARIO = { ticket: 500, drop: 0.10, tbill: 0.04, weeks: 8, valueOfTime: 10,
  tickets: [200, 500, 2000], drops: [0.05, 0.10, 0.20], tbills: [0.02, 0.04, 0.06], horizons: [4, 8, 12] };
radar.scenario = SCENARIO;
radar.colLabels = ['Rank', 'Protocol', 'Category', 'TVL', 'Value if launches', 'Implied value', 'Share', '7d', 'Data check', 'Verdict', 'Net/hour'];
radar.dataLabels = ['complete', 'age missing', 'age low-confidence', '7-day change missing', 'big 7-day move'];
// F2 seal (V3): fingerprint of the model functions the page executes live.
// The page recomputes the same hash from Function.prototype.toString and
// compares it with this recorded value; identical means the same code
// produced board.json. (main.ts is not a dashboard file, so this costs no
// dossier bytes.) Verified deterministic: Node and browser agree (a402d01b;
// was 39caf1c3 in V3; changed in V4 Part 0e when SCENARIO moved to data.js
// and netEconomics took the $10/h default as a literal).
function sealHashStr(s: string): string {
  let x = 0;
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0;
  return x.toString(16);
}
const SEAL_FNS = ['fitSizeCurve', 'predictSize', 'looStats', 'wfCov', 'fitShare', 'shareOf', 'predM1', 'wfMed', 'netEconomics'];
radar.seal = sealHashStr(SEAL_FNS.map((n) => String((RadarModel as Record<string, unknown>)[n])).join(''));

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
