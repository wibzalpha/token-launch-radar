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
  "<strong>Filter.</strong> Ranked only if it records no token (no gecko_id, no symbol) and its category is not Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked BTC or CEX. Rows with a version marker or a whole word wrapped, staked or staking in the name rank as family representatives, except one family duplicate: aera-v2 is the same family as aera-v3 (the higher-TVL row), so it is kept once. Above the $50M floor but off the sealed watchlist: ranked, not held out — 0 held out, coverage 213 of 214.",
  "<strong>Valuation.</strong> Three numbers name the value, plainly, everywhere: \"Value if a token launches\", \"Share of comparables that record a token\", \"Implied value (value × share)\". Value if launches comes from a size curve on the 92 distinct tokens that trade and pass the same product screen as the board candidates: ln(value if launches) = a + b × ln(TVL/$100M), ordinary least squares (refitted live here). The slope is below 1, so a bigger TVL earns a smaller share of it. The range is the central 50% of the leave-one-out residuals of the value-if, multiplied by the share. The range carries the uncertainty; there is no confidence word next to it.",
  "<strong>Share.</strong> The share is a second model: logistic regression on the 442 protocols the product screen leaves in, from years listed, ln TVL and 7-day growth (refitted live). It asks a different question: the share of comparables that already record a token. Age and growth enter through this share: they predict token presence, not value. The implied value is the product: the cohort average — what a token is worth for protocols like this one, counting those that record no token as zero. It is the entry's own hypothetical claim. The rules say: \"This bounty asks what a token would be worth if the protocol's record stayed as it is, and what a reader should do to farm the protocol before or after it issues one; it does not predict whether or when a token is issued, and a board's implied value is the entry's own claim, never one make.fun makes.\" So the product is not a probability that this protocol issues a token, nor a forecast. Each detail view shows the share ± from 100 seeded bootstrap refits. Coverage was measured for the value-if-launched range only (stated 50%, actual 60% walk-forward; 80%: stated 80%, actual 74%); no coverage was measured for the product range itself, because the share multiplies the whole range.",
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
  { stage: 0, cvBrier: 0.2493, wfBrier: 0.3523, aucCv: 0.4027, aucWf: 0.5000, sign: null, verdict: 'base' },
  { stage: 1, cvBrier: 0.2160, wfBrier: 0.2338, aucCv: 0.7033, aucWf: 0.5170, sign: 100, verdict: 'kept' },
  { stage: 2, cvBrier: 0.2123, wfBrier: 0.2255, aucCv: 0.7158, aucWf: 0.5922, sign: 100, verdict: 'kept' },
  { stage: 3, cvBrier: 0.2093, wfBrier: 0.2236, aucCv: 0.7231, aucWf: 0.6038, sign: 100, verdict: 'kept' },
  { stage: 4, cvBrier: 0.1993, wfBrier: 0.2274, aucCv: 0.7535, aucWf: 0.5985, sign: 100, verdict: 'dropped' },
  { stage: 5, cvBrier: 0.2003, wfBrier: 0.2267, aucCv: 0.7506, aucWf: 0.5848, sign: 68, verdict: 'not reached' } ],
  winner: 3, wfN: 192, wfTrain: 191 };
// Value ladder, recorded part (tools/v8-partb.mjs, screened comparables): M0 and M3-M6 LOO/WF errors.
// M1/M2 are live (model.js looStats + wfMed/wfCov). Moved from dashboard/app.js
// in V4 Part 0c: recorded data, not code; the display code stays in dashboard/.
const RECORDED_LADDER = { suf: ['v1 model', 'flat median', 'size curve', '+ category', '+ 7-day growth', '+ years listed', '+ chain count', 'placebo (growth shuffled)'],
  rec: { M0: [4.9387, 4.8649], M3: [3.4379, 2.1427], M4: [3.7792, 2.2092], M5: [3.7459, 20.9944], M6: [3.5478, 25.7692], MP: [3.5648, 2.5949] } };
// Share quality, recorded (tools/v8-partb.mjs): S3, the kept share model.
const SHARE_QUAL = { cvBrier: 0.2093, wfBrier: 0.2236, cvAuc: 0.7231, wfAuc: 0.6038, stage: 3 };

const { rows, radar, stats } = RadarModel.buildBoard(snapshot, { stepsFn: RadarModel.farmSteps, bootFn: shareBoot, shareLadder: SHARE_LADDER, tables: TABLES });
radar.method = METHOD;
radar.disclosures = DISCLOSURES;
radar.tables = TABLES;
radar.recordedLadder = RECORDED_LADDER;
radar.shareQual = SHARE_QUAL;
// F2: one plain sentence on what drives every row's value.
radar.f2 = 'Three snapshot figures drive every row\u2019s value: TVL sets the value if a token launches through the size curve; seven-day growth and how long the protocol has run with no token move the share of comparables that record a token; the implied value is the product of the two.';
// Scenario defaults + board labels (moved from dashboard in V4 Part 0e:
// display data, not code; the page reads them from data.js).
const SCENARIO = { ticket: 2000, drop: 0.10, tbill: 0.04, weeks: 8, valueOfTime: 10,
  tickets: [200, 500, 2000, 5000], drops: [0.05, 0.10, 0.20], tbills: [0.02, 0.04, 0.06], horizons: [4, 8, 12] };
radar.scenario = SCENARIO;
radar.vmatrixCap = 'Counts by ticket x drop. Cells: FARM / MARGINAL / SKIP counts. What-if only if a token launches; defaults unchanged.';
radar.expKeys = ['rank', 'slug', 'name', 'category', 'tvl', 'valueIf', 'implied', 'share', 'change7d', 'dataCheck', 'verdict', 'netPerHour', 'netZeroDrop'];
// Page skeleton (moved from dashboard/index.html in V8 Part R: static
// markup with empty containers; the page fills values. Display code
// stays in dashboard/app.js; no number is produced here.
radar.pageTpl = `<header>
<button id="theme">Dark/light</button>
<h1>Token Launch Radar</h1>
<p class="promise">Protocols that record no token, ranked by value if launches × share of comparables.</p>
<p class="muted">Snapshot <span id="asof"></span> · <span id="floor"></span> TVL · <span id="counts"></span></p>
</header>
<main>
<section id="funnel" class="card" aria-labelledby="funnel-h">
<h2 id="funnel-h">The funnel</h2>
<ol id="funnel-list"></ol>
<p id="coverage"></p>
<div id="acct"></div>
</section>
<section id="evidence" class="card" aria-labelledby="evidence-h">
<h2 id="evidence-h">Evidence — live and recorded †</h2>
<p class="muted" id="ev-intro"></p>
<p id="proof-line"></p>
<div class="evgrid" id="evgrid"></div>
<p id="evidence-note" class="muted"></p>
<div id="chart"></div>
<p id="share-note" class="muted"></p>
<p class="muted" id="range-note"></p>
</section>
<section class="controls card" aria-label="Filters">
<input id="q" type="search" placeholder="Search name or slug" aria-label="Search by name or slug">
<select id="cat" aria-label="Category"></select>
<select id="chain" aria-label="Chain"></select>
<select id="data" aria-label="Data check"></select>
<select id="range" aria-label="Implied value range"></select>
<button id="reset" type="button">Reset</button><button id="exp-csv" type="button">Export CSV</button><button id="exp-json" type="button">Export JSON</button>
<p id="result-count" role="status"></p>
<div class="sc" aria-label="Scenario (what-if)"><select id="sc-ticket" aria-label="Ticket"></select><select id="sc-drop" aria-label="Drop share"></select><input id="sc-drop-r" type="range" min="0.05" max="0.20" step="0.05" aria-label="Drop share slider" title="Drop share"><output id="sc-drop-v"></output><select id="sc-tbill" aria-label="T-bill rate"></select><select id="sc-weeks" aria-label="Horizon"></select><input id="sc-weeks-r" type="range" min="4" max="12" step="4" aria-label="Horizon slider" title="Horizon in weeks"><output id="sc-weeks-v"></output></div>
<p id="chips" role="group" aria-label="Filters"></p>
<div id="vmatrix"></div>
<p id="scenario-line" class="muted"></p>
</section>
<section id="detail" class="card detail" hidden aria-live="polite"></section>
<p role="tablist" aria-label="Tables"><button type="button" class="chip on" id="tab-board">Board</button> <button type="button" class="chip" id="tab-trades">Token trades</button> <button type="button" class="chip" id="tab-ledger">Ledger</button> <span class="legend" id="star-legend"></span></p>
<div id="pins"></div>
<div id="pane-board" class="tablewrap">
<table id="board" aria-label="Ranked protocols">
<thead><tr></tr></thead>
<tbody id="rows"></tbody>
</table>
</div>
<section id="summary" class="card" aria-labelledby="summary-h">
<h2 id="summary-h">Summary — live</h2>
<p id="f2"></p>
<div class="sumgrid">
<div><h3>Held-out miss</h3><p id="sum-miss"></p></div>
<div><h3>Range honesty</h3><p id="sum-range"></p></div>
<div><h3>Share model quality †</h3><p id="sum-share"></p></div>
<div><h3>Terms that survived</h3><p id="sum-terms"></p></div>
<div><h3>Worth farming at this plan</h3><p id="sum-farm"></p></div>
<div><h3>Watchlist covered</h3><p id="sum-watch"></p></div>
</div>
<p class="muted">† Recorded audit values; the rest refits live on every load.</p>
</section>
<div id="calib" class="card"></div>
<section id="basket" class="card" aria-labelledby="basket-h">
<h2 id="basket-h">Basket planner</h2>
<p class="muted">Greedy by net/hour at the current scenario: best net/hour first while the budget and hours last. Hours budget is hours/week × the horizon weeks. One ticket per row.</p>
<label>Budget $ <input id="bk-budget" type="number" value="10000" min="0" step="100"></label>
<label>Hours/week <input id="bk-hours" type="number" value="3" min="0" step="0.5"></label>
<button id="bk-go" type="button">Plan basket</button>
<p id="bk-out"></p>
</section>
<p id="f5note" class="muted"></p>
<p id="nearfarm"></p>
<p id="best"></p>
<p id="noshow" class="muted" hidden>No rows match these filters. <button id="reset2" type="button">Reset filters</button></p>
<div id="pane-trades" hidden>
<p id="trades-count" class="muted"></p>
<input id="tq" type="search" placeholder="Search token trades" aria-label="Search token trades">
<div class="tablewrap"><table id="trades" aria-label="Protocols that record a token">
<thead><tr><th><button type="button" data-k="0">Protocol</button></th><th><button type="button" data-k="1">Category</button></th><th class="num"><button type="button" data-k="2">TVL</button></th><th class="num"><button type="button" data-k="3">Market cap</button></th></tr></thead>
<tbody id="trades-rows"></tbody>
</table></div>
</div>
<div id="pane-ledger" hidden>
<p id="ledger-count" class="muted"></p>
<input id="lq" type="search" placeholder="Search the ledger" aria-label="Search the ledger">
<div class="tablewrap"><table id="ledger" aria-label="Ledger of all screened protocols">
<thead><tr><th><button type="button" data-k="0">Protocol</button></th><th><button type="button" data-k="2">Bucket</button></th><th><button type="button" data-k="3">Reason</button></th></tr></thead>
<tbody id="ledger-rows"></tbody>
</table></div>
</div>
<p class="legend">Implied value = value if launches × share. Share is not a launch probability.</p>
<p id="conf-note" class="legend"></p>
<section id="heldout" class="card" aria-labelledby="heldout-h">
<h2 id="heldout-h">Held out of the ranking</h2>
<p id="heldout-reason"></p>
<div class="tablewrap"><table id="heldout-table">
<thead><tr><th>Protocol</th><th>Category</th><th>TVL</th><th>Tag</th></tr></thead>
<tbody id="heldout-rows"></tbody>
</table></div>
</section>
<section id="excluded" class="card" aria-labelledby="excluded-h">
<h2 id="excluded-h">Never ranked — token trades, and the screen would remove them anyway</h2>
<p id="excl-note" class="muted"></p>
<div class="tablewrap"><table aria-label="Largest tokened protocols removed by the product screen">
<thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th>Why it never ranks</th></tr></thead>
<tbody id="excl-rows"></tbody>
</table></div>
</section>
<section id="method" class="card" aria-labelledby="method-h">
<h2 id="method-h">Methodology</h2>
<div id="method-body"></div>
</section>
</main>
<footer class="muted">
<p>Values in whole US dollars.</p>
</footer>
`;

// Stylesheet (moved from dashboard/app.css in V8 Part R: static
// presentation, no numbers; app.js injects it as a <style> element).
radar.cssTpl = `:root{color-scheme:light dark;--bg:light-dark(#f7f5f0,#0d1420);--sf:light-dark(#fff,#131c2c);--tx:light-dark(#1c2330,#e8e6e1);--mu:light-dark(#55606e,#a8b0bd);--bd:light-dark(#d8d2c6,#2a3648);--b:1px solid var(--bd);--ac:light-dark(#8a5a00,#e8a33d);--so:light-dark(#fdf3dd,#2a2113);--oa:light-dark(#fff,#14100a);--dot:light-dark(#1565c0,#8ab4f8);--a:#2e7d32;--c:#66bb6a;--d:#fb8c00;--e:#1565c0;--f:#64b5f6;--g:light-dark(#616,#8a8a8a);--h:#9e9;--i:#bdb;--j:#e0e;--k:#7b1fa2}
#theme{float:right}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,sans-serif}
header,main,footer{max-width:1408px;margin:0 auto;padding:0 16px}
header{padding:2px 0 2px}
h1,h2{margin:0 0 2px}h1{font-size:23px;line-height:1.2}h2{font-size:18px;line-height:1.25}
h3{font-size:14px;margin:2px 0}
p{margin:0 0 2px}
.promise{font-size:15px}
.muted,.legend{color:var(--mu)}
#evidence .muted{font-size:13px;line-height:1.4}
.card,.note{border-radius:8px;padding:4px}
.card{background:var(--sf);border:var(--b);margin:4px 0}
a{color:var(--ac)}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer;background:var(--sf);color:var(--tx);border:var(--b);border-radius:8px}
.pin{background:none;border:0;padding:0 2px}
:focus-visible{outline:2px solid var(--ac);outline-offset:2px;border-radius:4px}
#funnel{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;padding:2px 16px}
#funnel h2{font-size:15px;margin:0}
#funnel-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:2px 8px}
#funnel-list li{display:flex;align-items:baseline;gap:4px}
#funnel-list li+li::before{content:"→";color:var(--mu)}
#funnel-list b{font-size:14px}
#funnel-list span{font-size:12px;color:var(--mu)}
.legend{font-size:13px}
.controls{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:2px 16px}.controls input,.controls select,.controls button,#tq{padding:5px 8px;border:var(--b);border-radius:8px;min-height:32px}.controls input,.controls select,#tq{background:var(--bg)}
.controls input{flex:0 1 180px}
#acct{flex:1 1 100%}
.controls>button{padding:5px 12px;border-color:var(--ac);background:var(--ac);color:var(--oa)}
.sc{display:flex;flex-wrap:wrap;gap:6px;flex:1 1 100%}.sc select,.sc input{min-height:30px}
#chips{flex:1 1 400px;margin:0;display:flex;flex-wrap:wrap;gap:8px}
#scenario-line{flex:1 1 100%;margin:0}
#vmatrix{flex:1 1 600px;overflow-x:auto;font-size:11px}#vmatrix td,#vmatrix th{padding:0 4px;font-size:11px}#vmatrix table,.sens{width:auto}
#best{margin:0}
.chip{padding:3px 8px;border:var(--b);border-radius:999px;background:var(--bg);white-space:nowrap}
.vf::before{content:"● "}.vm::before{content:"◆ "}.vs::before{content:"○ "}
.stag{font-size:11px;border:var(--b);border-radius:3px;padding:0 2px}
.chip.on{background:var(--ac);color:var(--oa);border-color:var(--ac)}
#result-count{margin:0 0 0 auto}
.tablewrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{padding:8px;text-align:left;border-bottom:var(--b);white-space:nowrap}
#board th,#board td{padding:1px 6px}
#board{font-size:12px;line-height:1.35}
#board td:nth-child(3),#board td:nth-child(9),#board td:last-child,#heldout-table td:last-child{white-space:normal}
thead th{position:sticky;top:0;background:var(--sf);z-index:1}
thead button{background:none;border:0;padding:0;font-weight:700;color:var(--tx);text-decoration:underline dotted}
tbody tr:hover{background:var(--so)}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.bar{display:block;width:96px;height:3px;background:var(--bd);border-radius:3px;position:relative;margin-top:0}
.bar i,.bar b{position:absolute;background:var(--ac)}.bar i{top:0;height:3px;opacity:.45;border-radius:3px}
.bar b{top:-2px;width:2px;height:7px}
.detail h2{font-size:24px}
.detail h3{margin-top:12px}
.plan-table td{padding:6px 8px}
.detail-grid{display:grid;grid-template-columns:1fr 1.4fr;gap:0 24px}
.plan-table td:nth-child(2){white-space:normal}

dl{display:grid;grid-template-columns:minmax(120px,1fr) 2fr;gap:6px 16px;margin:0 0 8px}
dt{font-weight:700}
dd{margin:0}
.note{border:1px solid var(--ac);background:var(--so);margin:16px 0}
.nav{display:flex;justify-content:space-between;gap:8px;margin-top:16px}
@media (max-width:560px){h1{font-size:24px}dl{grid-template-columns:1fr}dd{margin-bottom:8px}.sumgrid{grid-template-columns:1fr}}
.evgrid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 16px}
.sumgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 16px}
.sumgrid h3{font-size:13px;margin:0;color:var(--mu)}
.sumgrid p{margin:0;font-size:15px}
#chart svg{max-width:100%;height:auto}
.evgrid>div{min-width:0}
.evgrid table{font-size:11px}
.evgrid th,.evgrid td{padding:1px 6px}
.winner td{font-weight:700;background:var(--so)}
@media (max-width:1100px){.evgrid{grid-template-columns:1fr 1fr}}
@media (max-width:900px){.detail-grid{grid-template-columns:1fr}.evgrid{grid-template-columns:1fr}}
#calib svg{max-width:100%;height:auto;display:block;margin:0 auto}
/* F13 visual pass: header band, cards, tabs, pills not colour alone. */
header{background:var(--so);border-bottom:2px solid var(--ac);padding:4px 16px 6px}
.card{box-shadow:0 1px 2px rgba(20,20,20,.15)}
[role="tablist"]{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.chip.on{text-decoration:underline}
.sumgrid>div{border:var(--b);border-radius:8px;padding:6px 8px;background:var(--bg)}
input[type="range"]{accent-color:var(--ac);min-height:32px}
#tq{width:100%;margin:0 0 8px}
`;
radar.exclNoteTpl = 'The largest ~0~ protocols that record a token and fail the product screen — they never rank, and would fail the screen even with no token. By reason: ~1~ category, ~2~ word, ~3~ exchange, ~4~ version. Nothing is held out: every above-floor protocol that records no token is ranked.';
// F3: tokened protocols the product screen would remove anyway, largest first.
const exclRows = [];
const exclCounts = { category: 0, word: 0, exchange: 0, version: 0 };
for (const p of snapshot.protocols) {
  if (RadarModel.noToken(p)) continue;
  const why = RadarModel.prodExcl(p, TABLES);
  if (!why) continue;
  exclCounts[why]++;
  const reason = why === 'category' ? 'category: ' + p.category : why === 'word' ? 'wrapped / staked / staking word in the name' : why === 'exchange' ? 'name starts with an exchange name' : 'version marker in the name';
  exclRows.push([p.name, p.category, p.tvl_usd, reason]);
}
exclRows.sort((a, b) => b[2] - a[2] || (a[0] < b[0] ? -1 : 1));
radar.excl = { rows: exclRows.slice(0, 12), total: exclRows.length, counts: exclCounts };
// F4 ledger: every screened protocol in exactly one bucket; buckets sum to 758.
// V9: ranked 213 (40 watchlist + 173 below floor) + held out 0 + family
// duplicate excluded 1 (aera-v2; the kept row is named in its reason).
const watchSet = {};
for (const w of snapshot.watchlist) watchSet[w] = 1;
const boardSlugs = new Set(rows.map((r) => r.slug));
const dupBySlug = {};
for (const d of radar.dupExcluded) dupBySlug[d[0]] = d;
const ledger = [];
for (const p of snapshot.protocols) {
  if (!RadarModel.noToken(p)) {
    ledger.push([p.name, p.slug, (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) ? 'token trades · valid cap' : 'token trades · no usable cap', (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) ? 'records a token with a usable market cap' : 'records a token, no usable market cap']);
    continue;
  }
  if (dupBySlug[p.slug]) { ledger.push([p.name, p.slug, 'family duplicate excluded', 'same family as ' + dupBySlug[p.slug][4] + ' (higher TVL), kept once']); continue; }
  if (boardSlugs.has(p.slug)) { ledger.push([p.name, p.slug, watchSet[p.slug] ? 'ranked · watchlist' : 'ranked · below floor', watchSet[p.slug] ? 'on the sealed watchlist, ranked' : 'below the ' + RadarModel.fmtUsd(snapshot.floor_usd) + ' floor, ranked']); continue; }
  const why = RadarModel.prodExcl(p, TABLES);
  if (why) { ledger.push([p.name, p.slug, 'removed by screen · ' + why, why === 'category' ? 'category: ' + p.category : why === 'word' ? 'wrapped / staked / staking word in the name' : why === 'exchange' ? 'name starts with an exchange name' : 'version marker in the name']); continue; }
  ledger.push([p.name, p.slug, 'held out', 'above the ' + RadarModel.fmtUsd(snapshot.floor_usd) + ' floor but off the sealed watchlist']);
}
radar.ledger = ledger;
// F8 rank ranges: 200 seeded bootstrap refits (tools/rank-boot.mjs).
const { rankBoot } = await import('./tools/rank-boot.mjs');
const bySlug = {};
for (const p of snapshot.protocols) bySlug[p.slug] = p;
radar.rankRange = rankBoot(
  radar.fitTokens.map((t) => ({ tvl: t[0], mcap: t[1] })),
  radar.shareTokens.map((s) => ({ tvl: s[0], ageDays: s[1], chg: s[2], nchains: s[3], category: s[4], y: s[5] })),
  radar.rows.map((a) => ({ tvl: a[3], ageDays: bySlug[a[0]].listed_at === '2025-05-20' ? null : a[5], chg: a[4], nchains: a[15], category: a[2] })));
radar.flipNames = ['drop 15%', 'drop 20%', 'ticket $5,000', '4 weeks'];
radar.noFlip = '; no single change flips it; short $';
radar.verifyTpl = 'Verify first: find \'~0~\' on DefiLlama; confirm it shows ~1~, TVL ~2~ S.';
radar.f5noteTpl = 'Default changed in V8: ticket $500 → $2,000 (pre-registered in tools/prereg-v8.md); verdict rule unchanged — FARM if net/hour ≥ $10, MARGINAL if net > $0, else SKIP. At this default: FARM ~0~, MARGINAL ~1~, SKIP ~2~.';
radar.scenarioTpl = 'What-if: $~0~ ticket, ~1~% drop, ~2~% T-bill, ~3~ weeks. FARM ~4~: ~4~ rows clear $~5~/hour here. Verdicts apply only if a token launches.';
radar.rankSpanTpl = 'Watchlist 40/40 ranked: best rank ~0~, worst rank ~1~, median ~2~';
radar.colLabels = ['Rank', 'Protocol', 'Category', 'TVL', 'Value if launches', 'Implied value', 'Share', '7d', 'Data check', 'Verdict', 'Net/hour', 'Net-zero drop'];
radar.dataLabels = ['complete', 'age missing', 'age low-confidence', '7-day change missing', 'big 7-day move'];
// Evidence tables (V5 Part 0b): titles + heads + tbody ids; the page builds
// the three tables from this spec. Display data, not code.
radar.evTables = [['Value ladder', ['Model', 'LOO', 'WF'], 'evidence-loo'], ['Share ladder', ['Model', 'CV', 'WF', 'CV AUC', 'WF AUC', 'Sign', 'Verdict'], 'evidence-share'], ['Printed range: stated vs actual', ['Interval', 'Stated', 'LOO', 'Later'], 'evidence-cov']];
// Size-curve chart skeleton (V5 Part 0b): heading, svg frame and caption;
// the page fills axis ticks, band, curve and dots.
radar.chartTpl = `<h3>Size curve — market cap against TVL (log scales)</h3><svg viewBox="0 0 1100 170" width="1100" style="display:block;margin:0 auto" role="img" aria-label="Market cap against TVL, fitted curve and 50 percent band"><g fill="currentColor" stroke="currentColor" font-size="11">~0~<text x="~1~" y="~2~" text-anchor="middle" stroke="none">TVL (log)</text></g><polygon points="~3~" style="fill:var(--dot)" opacity="0.12"/><polyline points="~4~" fill="none" style="stroke:var(--dot)" stroke-width="2"/>~5~~6~</svg><p class="muted">Blue dots: 92 tokened protocols; line: fitted curve, band: middle 50%; hollow dots: 213 ranked rows. Both axes are log scales.</p>`;
// Accounting bar skeleton + bucket labels/colors (V5 Part 0b).
radar.acctTpl = `<svg viewBox="0 0 758 20" width="100%" height="20" role="img" aria-label="Accounting: all 758 screened protocols">~0~</svg><p class="legend">~1~ · Buckets sum to ~3~ of ~4~ screened~5~</p><p class="legend">Removed by screen or as a family duplicate: ~2~</p>`;
radar.acctMeta = [['watchlist', 'var(--a)'], ['below floor', 'var(--c)'], ['held out', 'var(--d)'], ['tokened · valid cap', 'var(--e)'], ['tokened · no cap', 'var(--f)'], ['category', 'var(--g)'], ['version', 'var(--h)'], ['word', 'var(--i)'], ['exchange', 'var(--j)'], ['family duplicate', 'var(--k)']];
// Calibration bins (V9 audit, tools/v9-partb.mjs): held-out 5-fold predictions
// of the kept share model S3, 10 equal-count bins, [n, mean predicted, observed].
// The F11 chart renders these recorded bins, not a live in-sample refit.
radar.calibBins = [[45, 0.2285, 0.2000], [45, 0.3274, 0.2444], [44, 0.4055, 0.5227], [44, 0.4576, 0.4773], [44, 0.5094, 0.5909], [44, 0.5738, 0.5909], [44, 0.6387, 0.6136], [44, 0.7071, 0.5682], [44, 0.7969, 0.8409], [44, 0.8901, 0.8864]];
radar.slNames = ['S0 base', 'S1 + years', 'S2 + ln TVL', 'S3 + growth', 'S4 + category', 'S5 + chains'];
// Evidence + confidence notes (V5 Part 0b): prose with ~N~ placeholders.
radar.shareNoteTpl = 'Logistic on ~0~; WF ~1~ earlier / ~2~ later. Coefficients: intercept ~3~, years ~4~, ln TVL ~5~, growth ~6~. Median years ~7~. Kept: Brier fell in both.';
radar.evNoteTpl = 'Median multiplicative error on held-out tokens (lower is better); WF ~0~ earlier / ~1~ later.';
radar.confNoteTpl = 'Implied value = value if launches × share (cohort average, not a launch probability). ~0~ of ~1~ rows have a data gap; the range carries the uncertainty.';
radar.bestNone = 'no row has positive net per hour at this scenario.';
radar.evIntro = 'Live: value ladder M1–M2, coverage. † Recorded: M0, M3–M6 (tools/v8-partb.mjs 516d9f4f); share ladder S0–S5 (tools/v2b-share.mjs cbae76ad). V9 re-audit (tools/v9-partb.mjs 21f5e8ec) added a 2-fold split and kept M2+S3: value 2-fold miss ×3.47, share 2-fold Brier 0.209, AUC 0.728.';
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
radar.detailTpl = `<h2>#~0~ ~1~</h2><p class="muted">~2~ · ~3~</p><div class="detail-grid"><div><h3>Valuation breakdown</h3><dl><dt>TVL</dt><dd>~4~</dd><dt>Size curve</dt><dd>ln(value if launches) = ~5~ + ~6~ × ln(TVL/$100M), OLS on ~7~ tokens; slope < 1</dd><dt>Value if a token launches</dt><dd>~8~ — ratio ~9~ of TVL</dd><dt>Share of comparables</dt><dd>~10~ — logistic on ~11~; intercept ~12~, years ~13~, ln TVL ~14~, growth ~15~.</dd><dt>Share uncertainty</dt><dd>±~16~pp (middle 50% of 100 seeded bootstrap refits: ~17~%–~18~%)</dd><dt>Implied value</dt><dd>~19~ = ~20~ × ~21~</dd><dt>Range</dt><dd>~22~~23~–~24~ — value-if range × share. Coverage: value-if only, 50% stated / ~25~% WF; none for the product range.</dd><dt>7-day change</dt><dd>~26~</dd><dt>Age</dt><dd>~27~</dd><dt>Position</dt><dd>~28~</dd><dt>Data check</dt><dd>~29~ — the range carries the uncertainty</dd></dl><p class="muted">Position: TVL is a percentile (share of the ~57~ rows at or below this row); 7-day change and age are ranks from the smallest; share and value-if are ranks from the largest.</p><p class="muted">Cohort average — what a token is worth for protocols like this one, counting no-token protocols as zero — not a probability or a forecast.</p><h3>Nearest tokened protocols by TVL — context only</h3><div class="tablewrap"><table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap/TVL</th><th class="num">Curve predicts</th></tr></thead><tbody>~30~</tbody></table></div><p class="muted">Nearest by TVL among the 92 tokened protocols with a valid cap. Peers do not set this row\u2019s value; the curve does.</p>~31~</div><div><h3>Farm plan</h3><p class="muted">Playbook: ~32~ · on ~33~ · test capital ~34~ (assumption) · fee tier ~35~ ($~36~–$~37~ per tx, assumption; costs at midpoint).</p>~38~<p class="muted">~39~</p><h3>Net economics — what-if ($~40~ ticket, ~41~% drop, ~42~% T-bill, ~43~ weeks)</h3><dl><dt>Drop if a token launches</dt><dd>~44~</dd><dt>Fees</dt><dd>~45~</dd><dt>T-bill forgone</dt><dd>~46~</dd><dt>Net</dt><dd>~47~</dd><dt>Hands-on</dt><dd>~48~ h</dd><dt>Net per hour</dt><dd>~49~/h</dd><dt>Verdict</dt><dd>~50~ — share of comparables ~51~ (FARM if net/hour ≥ $10, MARGINAL if net > $0, SKIP if not)</dd><dt>Drop share that covers fees</dt><dd>~52~%</dd><dt>Drop share for net zero</dt><dd>~53~%</dd></dl><p class="muted">Half-share stress (share × 0.5): net ~59~, verdict ~60~. Net-zero: ticket ~61~ · horizon ~62~ weeks · drop ~53~%.</p><h3>Sensitivity — net by drop share and ticket</h3><div class="tablewrap"><table class="sens"><thead><tr><th>Drop / ticket</th><th class="num">$200</th><th class="num">$500</th><th class="num">$2,000</th><th class="num">$5,000</th></tr></thead><tbody>~58~</tbody></table></div><p class="muted">● = the current scenario. Net = drop − fees − T-bill forgone, at the ticket and drop share in each cell. Scale is dollars in each cell, not colour: no colour carries meaning.</p></div></div><div class="nav"><span>~54~</span><a href="~55~">Back to board</a><span>~56~</span></div>`;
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
