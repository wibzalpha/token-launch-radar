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
  "<strong>Limits.</strong> The snapshot has no fees, per-chain TVL, parentProtocol, audits or TVL history beyond the 7-day change. It also holds no descriptions, links, revenue, volume, FDV, supply, token address or launch date. The plans state gaps rather than inventing. The share is read from a cross-section, not a hazard: older protocols record tokens partly because tokens bring tracking and attention, and listed_at is a tracking date, not a launch date. Implied value is this entry's own hypothetical claim, not a prediction of whether or when a token is issued; no return is promised.",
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
radar.scenarioTpl = 'What-if: $~0~ ticket, ~1~% drop, ~2~% T-bill, ~3~ weeks. FARM ~4~: ~4~ rows clear $~5~/hour here. Verdicts apply only if a token launches.';
radar.rankSpanTpl = 'Watchlist 40/40 ranked: best rank ~0~, worst rank ~1~, median ~2~';
radar.colLabels = ['Rank', 'Protocol', 'Category', 'TVL', 'Value if launches', 'Implied value', 'Share', '7d', 'Data check', 'Verdict', 'Net/hour', 'Net-zero drop'];
radar.dataLabels = ['complete', 'age missing', 'age low-confidence', '7-day change missing', 'big 7-day move'];
// Evidence tables (V5 Part 0b): titles + heads + tbody ids; the page builds
// the three tables from this spec. Display data, not code.
radar.evTables = [['Value ladder', ['Model', 'LOO', 'WF'], 'evidence-loo'], ['Share ladder', ['Model', 'CV', 'WF', 'Sign', 'Verdict'], 'evidence-share'], ['Printed range: stated vs actual', ['Interval', 'Stated', 'LOO', 'Later'], 'evidence-cov']];
// Size-curve chart skeleton (V5 Part 0b): heading, svg frame and caption;
// the page fills axis ticks, band, curve and dots.
radar.chartTpl = `<h3>Size curve — market cap against TVL (log scales)</h3><svg viewBox="0 0 1100 170" width="1100" style="display:block;margin:0 auto" role="img" aria-label="Market cap against TVL, fitted curve and 50 percent band"><g fill="currentColor" stroke="currentColor" font-size="11">~0~<text x="~1~" y="~2~" text-anchor="middle" stroke="none">TVL (log)</text></g><polygon points="~3~" style="fill:var(--dot)" opacity="0.12"/><polyline points="~4~" fill="none" style="stroke:var(--dot)" stroke-width="2"/>~5~~6~</svg><p class="muted">Blue dots: 128 tokened protocols; line: fitted curve, band: middle 50%; hollow dots: 178 ranked rows. Both axes are log scales.</p>`;
// Accounting bar skeleton + bucket labels/colors (V5 Part 0b).
radar.acctTpl = `<svg viewBox="0 0 758 20" width="100%" height="20" role="img" aria-label="Accounting: all 758 screened protocols">~0~</svg><p class="legend">~1~ · Buckets sum to ~3~ of ~4~ screened~5~</p><p class="legend">Removed by screen: ~2~</p>`;
radar.acctMeta = [['watchlist', 'var(--a)'], ['below floor', 'var(--c)'], ['held out', 'var(--d)'], ['tokened · valid cap', 'var(--e)'], ['tokened · no cap', 'var(--f)'], ['category', 'var(--g)'], ['version', 'var(--h)'], ['word', 'var(--i)'], ['exchange', 'var(--j)']];
radar.slNames = ['S0 base', 'S1 + years', 'S2 + ln TVL', 'S3 + growth', 'S4 + category', 'S5 + chains'];
// Evidence + confidence notes (V5 Part 0b): prose with ~N~ placeholders.
radar.shareNoteTpl = 'Logistic on ~0~; WF ~1~ earlier / ~2~ later. Coefficients: intercept ~3~, years ~4~, ln TVL ~5~, growth ~6~. Median years ~7~. Kept: Brier fell in both.';
radar.evNoteTpl = 'Median multiplicative error on held-out tokens (lower is better); WF ~0~ earlier / ~1~ later.';
radar.confNoteTpl = 'Implied value = value if launches × share (cohort average, not a launch probability). ~0~ of ~1~ rows have a data gap; the range carries the uncertainty.';
radar.bestNone = 'no row has positive net per hour at this scenario.';
radar.evIntro = 'Live: value ladder M1–M2, coverage. † Recorded: M0, M3–M6 (tools/v2-audit.mjs bc5563ec); share ladder S0–S5 (tools/v2b-share.mjs cbae76ad).';
radar.rangeNote = 'Range = central 50% of LOO residuals; a category split failed walk-forward, so the pooled range stays.';
radar.funnelLabels = ['screened', 'record a token', 'record no token', 'removed by screen', 'held out', 'ranked'];
radar.rangeOpts = [['', 'Value: any'], ['ge100', '≥ $100M'], ['10-100', '$10M–$100M'], ['1-10', '$1M–$10M'], ['lt1', '&lt; $1M']];
radar.tradesCountTpl = '~0~ of ~1~ · ~2~ valid cap · ~3~ no usable cap · ~4~ screened · ~5~ ranked · ~6~ held out.';
radar.proofTpl = '<b>~0~</b> value-if · <b>~1~</b> shares · ranks 1..~2~ · watchlist 40/40 · ledger ~3~ · LOO <b>×~4~ vs ×~5~</b> · range <b>~6~ (stated 50%)</b> · same code produced board.json: <b>~7~</b> · seal <b>~9~</b> · refit ~8~s';
radar.colKeys = ['rank', 'name', 'category', 'tvl', 'valueif', 'implied', 'share', 'chg', 'data', 'verdict', 'nethour', 'breakeven'];
radar.sortIdx = { name: 1, category: 2, tvl: 3, implied: 6, valueif: 18, chg: 4, share: 17 };
radar.modelVersion = 'M2+S3';
// placeholders; the page fills values and boxes S tags once. The plan table
// and the S legend stay in app.js (check A2 reads them from its source).
// Detail view skeleton (V5 Part 0b): static markup + prose with ~N~
// placeholders; the page fills values and boxes S tags once. The plan table
// and the S legend stay in app.js (check A2 reads them from its source).
radar.detailTpl = `<h2>#~0~ ~1~</h2><p class="muted">~2~ · ~3~</p><div class="detail-grid"><div><h3>Valuation breakdown</h3><dl><dt>TVL</dt><dd>~4~</dd><dt>Size curve</dt><dd>ln(value if launches) = ~5~ + ~6~ × ln(TVL/$100M), OLS on ~7~ tokens; slope < 1</dd><dt>Value if a token launches</dt><dd>~8~ — ratio ~9~ of TVL</dd><dt>Share of comparables</dt><dd>~10~ — logistic on ~11~; intercept ~12~, years ~13~, ln TVL ~14~, growth ~15~.</dd><dt>Share uncertainty</dt><dd>±~16~pp (middle 50% of 100 seeded bootstrap refits: ~17~%–~18~%)</dd><dt>Implied value</dt><dd>~19~ = ~20~ × ~21~</dd><dt>Range</dt><dd>~22~~23~–~24~ — value-if range × share. Coverage: value-if only, 50% stated / ~25~% WF; none for the product range.</dd><dt>7-day change</dt><dd>~26~</dd><dt>Age</dt><dd>~27~</dd><dt>Position</dt><dd>~28~</dd><dt>Data check</dt><dd>~29~ — the range carries the uncertainty</dd></dl><p class="muted">Position: TVL is a percentile (share of the ~57~ rows at or below this row); 7-day change and age are ranks from the smallest; share and value-if are ranks from the largest.</p><p class="muted">Cohort average — what a token is worth for protocols like this one, counting no-token protocols as zero — not a probability or a forecast.</p><h3>Nearest tokened protocols by TVL — context only</h3><div class="tablewrap"><table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap/TVL</th><th class="num">Curve predicts</th></tr></thead><tbody>~30~</tbody></table></div><p class="muted">Nearest by TVL among the 128 tokened protocols with a valid cap. Peers do not set this row\u2019s value; the curve does.</p>~31~</div><div><h3>Farm plan</h3><p class="muted">Playbook: ~32~ · on ~33~ · test capital ~34~ (assumption) · fee tier ~35~ ($~36~–$~37~ per tx, assumption; costs at midpoint).</p>~38~<p class="muted">~39~</p><h3>Net economics — what-if ($~40~ ticket, ~41~% drop, ~42~% T-bill, ~43~ weeks)</h3><dl><dt>Drop if a token launches</dt><dd>~44~</dd><dt>Fees</dt><dd>~45~</dd><dt>T-bill forgone</dt><dd>~46~</dd><dt>Net</dt><dd>~47~</dd><dt>Hands-on</dt><dd>~48~ h</dd><dt>Net per hour</dt><dd>~49~/h</dd><dt>Verdict</dt><dd>~50~ — share of comparables ~51~ (FARM if net/hour ≥ $10, MARGINAL if net > $0, SKIP if not)</dd><dt>Drop share that covers fees</dt><dd>~52~%</dd><dt>Drop share for net zero</dt><dd>~53~%</dd></dl><h3>Sensitivity — net by drop share and ticket</h3><div class="tablewrap"><table class="sens"><thead><tr><th>Drop / ticket</th><th class="num">$200</th><th class="num">$500</th><th class="num">$2,000</th></tr></thead><tbody>~58~</tbody></table></div><p class="muted">● = the current scenario. Net = drop − fees − T-bill forgone, at the ticket and drop share in each cell.</p></div></div><div class="nav"><span>~54~</span><a href="~55~">Back to board</a><span>~56~</span></div>`;
// F2 seal (V3): fingerprint of the model functions the page executes live.
// The page recomputes the same hash from Function.prototype.toString and
// compares it with this recorded value; identical means the same code
// produced board.json. (main.ts is not a dashboard file, so this costs no
// dossier bytes.) Verified deterministic: Node and browser agree (9f4b60e4;
// was a402d01b in V4; changed in V5 Part 0b-9 when netEconomics factored
// the breakeven ratio and fitShare used Array(p).fill(0)).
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
