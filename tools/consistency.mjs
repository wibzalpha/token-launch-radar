// tools/consistency.mjs — C3: at capture time, read the DOM text of every number
// shown in each screenshot and assert it equals the value in board.json / data.js.
// Also asserts every ranked slug has a detail page and every link on the board and
// on a sample of detail pages resolves to a rendered view.
// Usage: cp to ~/playground-makefun/consistency.mjs && node consistency.mjs
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const OUT = '/tmp/token-radar-check/out1';
const URL = 'file://' + OUT + '/dashboard/index.html';
const PROJ = '/home/hatch/workspace/proyek/token-radar-01';
const R = JSON.parse(readFileSync(OUT + '/data.js', 'utf8').replace(/^window.RADAR=/, '').replace(/;\s*$/, ''));
const B = JSON.parse(readFileSync(OUT + '/board.json', 'utf8'));
const V8B = JSON.parse(readFileSync(PROJ + '/v8-partb.json', 'utf8'));
const AUDIT = { looErr: Object.fromEntries(Object.keys(V8B.loo).map((k) => [k, V8B.loo[k].medMiss])), wfErr: Object.fromEntries(Object.keys(V8B.wf).map((k) => [k, V8B.wf[k].medMiss])) };
const SHARE_AUDIT = JSON.parse(readFileSync(PROJ + '/v2b-share.json', 'utf8'));
// Node's own copy of the model, for the verdict/net comparison (V2-C Part B)
// and the filtered-story counts.
globalThis.window = {};
await import('/home/hatch/workspace/token-radar/dashboard/model.js');
const M = globalThis.RadarModel;
const SC = { ticket: 2000, drop: 0.10, tbill: 0.04, weeks: 8, valueOfTime: 10 };
function nphFmt(v) { return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2) + '/h'; }
function nodeVerdict(a) { return M.netEconomics(a, SC).verdict; }
const bySlug = {};
for (const r of R.rows) bySlug[r[0]] = r;
const boardBySlug = {};
for (const r of B.rows) boardBySlug[r.slug] = r;
function fmt(n) { if (n >= 1e9) return '$' + (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B'; if (n >= 1e6) return '$' + Math.round(n / 1e6) + 'M'; return '$' + Math.round(n / 1e3) + 'K'; }
function fmtPlan(n) { if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B'; if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M'; return fmt(n); }
const fails = [];
function check(name, ok, extra) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!ok) fails.push(name);
}
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

// --- 1-board.png: funnel, coverage, Top 10, first board rows.
await page.goto(URL);
await page.waitForSelector('#rows tr');
const funnel = await page.$eval('#funnel-list', (e) => e.textContent);
check('1-board funnel shows 758/416/342/128/0/213', ['758', '416', '342', '128', '0', '213'].every((n) => funnel.includes(n)));
check('1-board coverage 40/40', (await page.textContent('#coverage')).includes('40/40'));
check('1-board Top-10 strip removed (cut 1: the board shows the top rows)', (await page.$$('.topcard')).length === 0);
const firstRows = await page.$$eval('#rows tr', (rs) => rs.slice(0, 5).map((r) => r.textContent));
let rowsOk = true;
for (let i = 0; i < 5; i++) {
  const a = R.rows[i];
  if (!firstRows[i].includes(a[1]) || !firstRows[i].includes(fmt(a[3])) || !firstRows[i].includes(fmt(a[18])) || !firstRows[i].includes(fmt(a[6]))) rowsOk = false;
}
check('1-board first 5 rows (name, TVL, value-if, implied) match data.js', rowsOk);
check('1-board header counts match data.js', (await page.textContent('#counts')).includes('213 rows'));
// --- V4 G1: accounting bar — all 758 protocols in exclusive buckets, live sum.
check('accounting bar sums to 758 of 758 screened', (await page.$eval('#acct', (e) => e.textContent)).includes('758 of 758'));
check('accounting bar has 10 buckets', (await page.$$('#acct svg rect')).length === 10);
// --- V5 P2/P3: star legend by the tabs, accounting screen legend — both
// computed from the data.
check('star legend by the tabs names the watchlist count from data', (await page.textContent('#star-legend')).includes('★ = on the sealed watchlist (' + R.counts.watchlist + ')'));
// --- V7 X3: watchlist rank span — best/worst/median rank of the 40 watchlist
// rows, computed from data (ranks in row order are already ascending).
const wlRanks = [];
R.rows.forEach((a, i) => { if ((a[10] || '').indexOf('watchlist') >= 0) wlRanks.push(i + 1); });
const wlMed = (wlRanks[Math.floor((wlRanks.length - 1) / 2)] + wlRanks[Math.floor(wlRanks.length / 2)]) / 2;
check('watchlist rank span matches data', (await page.textContent('#star-legend')).includes('Watchlist ' + wlRanks.length + '/' + R.counts.watchlist + ' ranked: best rank ' + wlRanks[0] + ', worst rank ' + wlRanks[wlRanks.length - 1] + ', median ' + wlMed));
const acctText = await page.$eval('#acct', (e) => e.textContent);
check('accounting legend names the product-screen reasons from data', acctText.includes('Removed by screen') && acctText.includes(R.counts.excluded.category + ' category') && acctText.includes(R.counts.excluded.version + ' version') && acctText.includes(R.counts.excluded.word + ' word') && acctText.includes(R.counts.excluded.exchange + ' exchange'));
// --- Verdicts + net/hour (V2-C Part B): every board row's verdict and
// net/hour must equal Node's netEconomics at the default scenario.
const pageVerd = await page.$$eval('#rows tr', (rs) => rs.map((r) => {
  const t = r.querySelectorAll('td');
  return [t[1].textContent.trim(), t[9].textContent.trim(), t[10].textContent.trim()];
}));
let verdBad = 0, verdDetail = '';
const vc = { FARM: 0, MARGINAL: 0, SKIP: 0 };
for (let i = 0; i < R.rows.length; i++) {
  const a = R.rows[i];
  const ne = M.netEconomics(a, SC);
  vc[ne.verdict]++;
  const got = pageVerd[i];
  if (!got || got[0].indexOf(a[1]) !== 0 || got[1] !== ne.verdict || got[2] !== nphFmt(ne.netPerHour)) { verdBad++; if (!verdDetail) verdDetail = a[0] + ' page=' + JSON.stringify(got) + ' node=' + ne.verdict + '/' + nphFmt(ne.netPerHour); }
}
check('board verdict + net/hour match Node netEconomics at defaults (213 rows)', verdBad === 0, verdBad + ' bad' + (verdDetail ? ' e.g. ' + verdDetail : ''));
const chips = await page.textContent('#chips');
check('verdict chips match Node counts at defaults', chips.includes('FARM ' + vc.FARM) && chips.includes('MARGINAL ' + vc.MARGINAL) && chips.includes('SKIP ' + vc.SKIP), 'FARM ' + vc.FARM + ' MARGINAL ' + vc.MARGINAL + ' SKIP ' + vc.SKIP);
// --- F2 (V2-D): the scenario line under the chips, computed live.
const scLine = await page.textContent('#scenario-line');
check('scenario line states the what-if, the FARM count and the launch-only limit',
  scLine.includes('$2000') && scLine.includes('10%') && scLine.includes('4%') && scLine.includes('8 weeks') &&
  scLine.includes('FARM 94') && scLine.includes('$10/hour') && scLine.includes('only if a token launches'), scLine.slice(0, 200));
await page.goto(URL + '#sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
const scLine2 = await page.textContent('#scenario-line');
check('scenario line follows a changed scenario (FARM 159)', scLine2.includes('$2000') && scLine2.includes('20%') && scLine2.includes('FARM 159'), scLine2.slice(0, 200));
await page.goto(URL);
await page.waitForSelector('#rows tr');
// --- F3 (V2-D): exactly one verdict chip filled, tabs show the active pane.
await page.goto(URL + '#filter=~~~~~MARGINAL');
await page.waitForSelector('#rows tr');
const chipStates = await page.$$eval('#chips .chip[data-v]', (cs) => cs.map((c) => [c.textContent.trim(), c.classList.contains('on')]));
const onChips = chipStates.filter((s) => s[1]);
check('exactly one verdict chip is filled, and it is MARGINAL', onChips.length === 1 && onChips[0][0].startsWith('MARGINAL'), JSON.stringify(chipStates));
const tabOn = await page.$$eval('[role="tablist"] .chip', (cs) => cs.map((c) => [c.textContent.trim(), c.classList.contains('on')]));
check('Board tab is filled on the board, Token trades is not', tabOn[0][1] && !tabOn[1][1], JSON.stringify(tabOn));
await page.click('#tab-trades');
await page.waitForSelector('#trades-rows tr');
const tabOn2 = await page.$$eval('[role="tablist"] .chip', (cs) => cs.map((c) => c.classList.contains('on')));
check('Token trades tab is filled on the trades pane', !tabOn2[0] && tabOn2[1], JSON.stringify(tabOn2));
await page.click('#tab-board');
await page.goto(URL);
await page.waitForSelector('#rows tr');
// --- Proof section (C3): live refit, recompute, rank order, watchlist, ledger.
const proofText = await page.$eval('#proof-line', (e) => e.textContent);
check('proof: board values match 213/213', proofText.includes('213/213'));
check('proof: shares match 213/213', (proofText.match(/213\/213/g) || []).length >= 2);
check('proof: ranks run 1..213', proofText.includes('ranks 1..213'));
check('proof: watchlist covered 40/40', proofText.includes('watchlist 40/40'));
check('proof: ledger 758', proofText.includes('ledger 758'));
check('proof: held-out error size curve vs flat median', proofText.includes('×3.27') && proofText.includes('×4.65'));
const refitM = proofText.match(/refit ([\d.]+)s/);
check('proof: live refit time shown and under 3s', refitM !== null && parseFloat(refitM[1]) < 3, refitM ? refitM[1] + 's' : 'no time shown');
check('evidence heading says live and recorded †', (await page.textContent('#evidence-h')).includes('live') && (await page.textContent('#evidence-h')).includes('†'));
// --- V4 G2: size-curve chart — 92 tokened dots, 213 ranked on the curve,
// fitted curve + 50% band, log-scale caption.
check('size-curve chart has 92 tokened dots', (await page.$$('#chart svg circle:not([fill="none"])')).length === 92);
check('size-curve chart marks the 213 ranked rows on the curve', (await page.$$('#chart svg circle[fill="none"]')).length === 213);
check('size-curve chart has a fitted curve and a 50% band', (await page.$$('#chart svg polyline')).length === 1 && (await page.$$('#chart svg polygon')).length === 1);
check('size-curve caption names the 92 dots and the log scales', (await page.$eval('#chart', (e) => e.textContent)).includes('92 tokened protocols') && (await page.$eval('#chart', (e) => e.textContent)).includes('log scales'));
// --- V4 G5: tier chips, click + hash restore.
const tierChips = await page.$$eval('#chips .chip[data-t]', (cs) => cs.map((c) => c.textContent.trim()));
check('tier chips: All, Watchlist, Early, Off-list', tierChips.length === 4 && tierChips.includes('Watchlist') && tierChips.includes('Early') && tierChips.includes('Off-list'), tierChips.join(', '));
await page.click('#chips .chip[data-t="watchlist"]');
await page.waitForFunction(() => document.querySelector('#result-count').textContent.includes('40 of 213'));
check('Watchlist tier click shows 40 rows', (await page.textContent('#result-count')).includes('40 of 213'));
await page.goto(URL + '#filter=~~~~~~early');
await page.waitForSelector('#rows tr');
check('Early tier on direct load shows 173 rows', (await page.textContent('#result-count')).includes('173 of 213'));
const tierOn = await page.$$eval('#chips .chip[data-t]', (cs) => cs.filter((c) => c.classList.contains('on')).map((c) => c.textContent.trim()));
check('Early tier chip is filled on direct load', tierOn.length === 1 && tierOn[0] === 'Early', tierOn.join(', '));
// --- V5 Q3: sort presets + sort state in the hash.
const sortChips = await page.$$eval('#chips .chip[data-s]', (cs) => cs.map((c) => c.textContent.trim()));
check('sort presets: Rank, Net/hour, Share', sortChips.length === 3 && sortChips.includes('Rank') && sortChips.includes('Net/hour') && sortChips.includes('Share'), sortChips.join(', '));
await page.goto(URL + '#filter=~~~~~MARGINAL~~nethour~-1');
await page.waitForSelector('#rows tr');
const margNph = R.rows.filter((a) => nodeVerdict(a) === 'MARGINAL').map((a) => [a, M.netEconomics(a, SC).netPerHour]).sort((x, y) => y[1] - x[1]);
const firstRank = await page.$eval('#rows tr td span', (e) => e.textContent.trim());
check('sort state restores on direct load (MARGINAL, net/hour desc)', (await page.textContent('#result-count')).includes('90 of 213') && firstRank === String(R.rows.indexOf(margNph[0][0]) + 1), 'first rank ' + firstRank + ', expected ' + (R.rows.indexOf(margNph[0][0]) + 1));
const sortOn = await page.$$eval('#chips .chip[data-s]', (cs) => cs.filter((c) => c.classList.contains('on')).map((c) => c.textContent.trim()));
check('Net/hour preset is filled on direct load', sortOn.length === 1 && sortOn[0] === 'Net/hour', sortOn.join(', '));
const topShare = R.rows.filter((a) => nodeVerdict(a) === 'MARGINAL').slice().sort((x, y) => y[17] - x[17])[0];
await page.click('#chips .chip[data-s="share"]');
await page.waitForTimeout(200);
const firstShareRank = await page.$eval('#rows tr td span', (e) => e.textContent.trim());
check('Share preset click sorts by share desc and writes the hash', firstShareRank === String(R.rows.indexOf(topShare) + 1) && (await page.evaluate(() => location.hash)).includes('share~-1'), 'first rank ' + firstShareRank + ', hash ' + (await page.evaluate(() => location.hash)));
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.goto(URL + '#filter=~~~~~~offlist');
await page.waitForTimeout(400);
check('Off-list tier shows the held-out message, empty board', (await page.textContent('#result-count')).includes('0 held out') && (await page.$$('#rows tr')).length === 0);
await page.goto(URL);
await page.waitForSelector('#rows tr');
// --- V6 W1: verdict matrix — 12 live counts from the same verdict function,
// current scenario cell marked; caption states the what-if + defaults.
const mxCells = await page.$$eval('#vmatrix td', (tds) => tds.map((t) => t.textContent.trim()));
let mxOk = mxCells.length === 15;
for (let di = 0; di < 3 && mxOk; di++) {
  for (let ti = 0; ti < 4; ti++) {
    const c = [0, 0, 0];
    for (const a of R.rows) { const v = M.netEconomics(a, { ticket: R.scenario.tickets[ti], drop: R.scenario.drops[di], tbill: SC.tbill, weeks: SC.weeks }).verdict; c['FMS'.indexOf(v[0])]++; }
    const want = 'F' + c[0] + ' M' + c[1] + ' S' + c[2];
    const marked = R.scenario.tickets[ti] === SC.ticket && R.scenario.drops[di] === SC.drop;
    if (mxCells[di * 5 + ti + 1] !== (marked ? '● ' + want : want)) mxOk = false;
  }
}
check('verdict matrix: 12 counts equal Node netEconomics, current cell marked ●', mxOk, mxCells.join(' | '));
check('verdict matrix caption: what-if only if a token launches, defaults unchanged', (await page.$eval('#vmatrix', (e) => e.textContent)).includes('What-if only if a token launches') && (await page.$eval('#vmatrix', (e) => e.textContent)).includes('defaults unchanged'));
// --- V6 W2: net-zero drop column — values equal Node breakevenNet, sortable.
const beCells = await page.$$eval('#rows tr td:last-child', (tds) => tds.slice(0, 5).map((t) => t.textContent.trim()));
let beOk = true;
for (let i = 0; i < 5; i++) { const ne = M.netEconomics(R.rows[i], SC); if (beCells[i] !== (ne.breakevenNet * 100).toFixed(1) + '%') beOk = false; }
check('board net-zero drop column equals Node breakevenNet (first 5 rows)', beOk, beCells.join(', '));
await page.click('thead button[data-sort="breakeven"]');
await page.waitForTimeout(150);
const beFirst = await page.$eval('#rows tr td:last-child', (td) => td.textContent.trim());
const beMax = Math.max(...R.rows.map((a) => M.netEconomics(a, SC).breakevenNet));
check('net-zero drop sort desc puts the largest first', beFirst === (beMax * 100).toFixed(1) + '%', beFirst);
await page.goto(URL);
await page.waitForSelector('#rows tr');
const evSection = await page.$eval('#evidence', (e) => e.textContent);
check('evidence section never claims "every number" is live', !/every number/i.test(evSection));
check('evidence legend names both audit scripts', evSection.includes('tools/v8-partb.mjs') && evSection.includes('tools/v2b-share.mjs') && evSection.includes('tools/v9-partb.mjs'));
const evRows = await page.$$eval('#evidence-loo tr', (rs) => rs.map((r) => r.textContent));
check('evidence table: 8 models, M2 size curve is the winner', evRows.length === 8 && evRows.some((t) => t.includes('M2 size curve')) && evRows.some((t) => t.includes('MP placebo')) && (await page.$eval('#evidence-loo tr.winner', (e) => e.textContent)).includes('M2'));
// Value ladder (V3 F1): M1/M2 are LIVE (recomputed in the browser, no †);
// M0/M3-M6 are recorded from the audit, marked †. All seven rows must equal
// the audit within 0.01 (the live M1/M2 reproduce it exactly). Compare
// numerically, not by 2-decimal strings (4.865 prints as 4.87 while the
// full-precision audit 4.8649 prints as 4.86).
const looKeys = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'MP'];
let valRecOk = true;
for (let idx = 0; idx < 8; idx++) {
  const k = looKeys[idx];
  const nums = evRows[idx].match(/×([\d.]+)/g).map((s) => parseFloat(s.slice(1)));
  const live = (idx === 1 || idx === 2);
  if (nums.length !== 2 || Math.abs(nums[0] - AUDIT.looErr[k]) >= 0.01 || Math.abs(nums[1] - AUDIT.wfErr[k]) >= 0.01) valRecOk = false;
  if (live && evRows[idx].includes('†')) valRecOk = false;
  if (!live && !evRows[idx].includes('†')) valRecOk = false;
}
check('value ladder: M1/M2 live, M0/M3-M6 recorded †, all equal the audit', valRecOk);
// Recorded cells in data.js equal the audit JSONs (the share ladder; the
// value ladder is no longer carried in data.js — M1/M2 are live in the
// browser, M0/M3-M6 are literals in app.js, both checked above).
let dataRecOk = true;
for (let s = 0; s <= 5; s++) {
  if (Math.abs(R.shareLadder.rows[s].cvBrier - SHARE_AUDIT.cv[s].brier) >= 0.001 || Math.abs(R.shareLadder.rows[s].wfBrier - SHARE_AUDIT.wf[s].brier) >= 0.001) dataRecOk = false;
  if (s >= 1 && R.shareLadder.rows[s].sign !== SHARE_AUDIT.boot[s].same) dataRecOk = false;
}
check('recorded cells in data.js equal the audit JSONs', dataRecOk);
const auditHash = createHash('sha256').update(readFileSync('/home/hatch/workspace/token-radar/tools/v8-partb.mjs')).digest('hex');
const shareHash = createHash('sha256').update(readFileSync('/home/hatch/workspace/token-radar/tools/v2b-share.mjs')).digest('hex');
const audit9Hash = createHash('sha256').update(readFileSync('/home/hatch/workspace/token-radar/tools/v9-partb.mjs')).digest('hex');
check('audit scripts match the hashes named in the evidence legend', auditHash === '516d9f4f0ed1f8f38aba36cf62a4edecb78d06e77da2b69775855c4e5a4f3411' && shareHash === 'cbae76adb0807e243ae34859b75d7c1404d66e05571fd6d0ef1b3339068aa26b' && audit9Hash === '21f5e8eca9a0ecc26b0113405b05c616141c4dcff1eadf6638a02fdafd733c51', auditHash.slice(0, 8) + '/' + shareHash.slice(0, 8) + '/' + audit9Hash.slice(0, 8));
const shRows = await page.$$eval('#evidence-share tr', (rs) => rs.map((r) => r.textContent));
check('share ladder: 6 models, S3 is the winner', shRows.length === 6 && shRows.some((t) => t.includes('S3 + growth')) && (await page.$eval('#evidence-share tr.winner', (e) => e.textContent)).includes('S3'));
check('share ladder: S3 Brier values match the audit', shRows[3].includes('0.209') && shRows[3].includes('0.224'));
check('share ladder: S4 dropped, S5 not reached', shRows[4].includes('dropped') && shRows[5].includes('not reached'));
// Share ladder (cut 6, V2-C): all six rows are recorded from the audit,
// marked †; the live share refit is the coefficients + match count, not
// this table. Every Sign cell is recorded (bootstrap), marked †.
let shRecOk = true;
for (let s = 0; s <= 5; s++) {
  if (!shRows[s].includes(SHARE_AUDIT.cv[s].brier.toFixed(3)) || !shRows[s].includes(SHARE_AUDIT.wf[s].brier.toFixed(3)) || !shRows[s].includes('†')) shRecOk = false;
}
check('share ladder: S0-S5 recorded, equal the audit, marked †', shRecOk);
let signOk = true;
for (let s = 1; s <= 5; s++) {
  if (!shRows[s].includes(SHARE_AUDIT.boot[s].same + '/100†')) signOk = false;
}
check('share ladder: every Sign count recorded from the audit, marked †', signOk);
// F12: share-ladder AUC columns equal the Part B audit (CV + WF), marked †.
let aucOk = true;
for (let s = 0; s <= 5; s++) {
  if (!shRows[s].includes(V8B.shareCv[String(s)].auc.toFixed(3)) || !shRows[s].includes(V8B.shareWf[String(s)].auc.toFixed(3))) aucOk = false;
}
check('share ladder: AUC columns equal the audit (CV + WF), marked †', aucOk);
check('share ladder: 7 columns (Model, CV, WF, CV AUC, WF AUC, Sign, Verdict)', (await page.$eval('#evidence-share', (tb) => [...tb.closest('table').querySelectorAll('thead th')].map((t) => t.textContent))).join('|') === 'Model|CV|WF|CV AUC|WF AUC|Sign|Verdict');
const covRows = await page.$$eval('#evidence-cov tr', (rs) => rs.map((r) => r.textContent));
check('coverage table: 50% and 80% intervals shown', covRows.length === 2 && covRows[0].includes('50%') && covRows[1].includes('80%'));
// --- V3: seal (F2), best-in-scenario (F3).
check('seal: same code produced board.json: yes', proofText.includes('same code produced board.json: yes'));
check('proof line shows the seal value (V5)', proofText.includes('seal ' + R.seal), R.seal);
const bestHtml = await page.$eval('#best', (e) => e.innerHTML);
const bestLinks = await page.$$eval('#best a', (as) => as.map((a) => a.getAttribute('href')));
check('best in scenario: 3 rows with link, verdict and net/hour', bestLinks.length === 3 && bestLinks.every((h) => h.startsWith('#detail=')) && bestHtml.includes('/h'));

// --- 2-detail.png: veda detail (the screenshot row, V2-B1 rule: highest top-15,
// data check complete, no disclosure, no extreme 7-day move).
await page.goto(URL + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const d = bySlug['veda'];
const vedaRank = R.rows.indexOf(d) + 1;
const dt = await page.$eval('#detail', (e) => e.textContent);
check('2-detail rank + name', dt.includes('#' + vedaRank + ' Veda'), 'rank ' + vedaRank);
check('2-detail TVL', dt.includes(fmtPlan(d[3])), fmtPlan(d[3]));
check('2-detail value-if, implied + range', dt.includes(fmt(d[18])) && dt.includes(fmt(d[6])) && dt.includes(fmt(d[7])) && dt.includes(fmt(d[8])));
check('2-detail size curve (slope + intercept + ratio)', dt.includes(R.fit.b.toFixed(2)) && dt.includes(R.fit.a.toFixed(2)) && dt.includes(String(d[11])));
check('2-detail share with coefficients', dt.includes('Share of comparables') && dt.includes('intercept') && dt.includes('growth'));
check('2-detail share uncertainty from the bootstrap', dt.includes('Share uncertainty') && dt.includes('±') && dt.includes('100 seeded bootstrap refits'));
check('2-detail implied = value x share, cohort average', dt.includes('Implied value') && dt.includes(fmt(d[18]) + ' × ' + Math.round(d[17] * 100) + '%') && dt.includes('Cohort average'));
check('2-detail range wording (D19: coverage value-if only)', dt.includes('Coverage: value-if only') && dt.includes('none for the product range'));
// --- V4 G3: position percentiles + 5 nearest tokened peers by TVL.
// V5 P4: the position line is plain percentiles with row counts, computed
// from the data (TVL percentile = share at or below; 7-day change and age
// are ranks from the smallest; share and value-if are ranks from the largest).
function ordC(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'); }
function leC(list, v) { return list.filter((x) => x <= v).length; }
const tvAll = R.rows.map((r) => r[3]);
const cgAll = R.rows.filter((r) => r[4] !== null).map((r) => r[4]);
const agAll = R.rows.filter((r) => r[5] !== null).map((r) => r[5]);
const posExpect = 'TVL: ' + ordC(Math.round(leC(tvAll, d[3]) / R.rows.length * 100)) + ' percentile of ' + R.rows.length +
  ' · 7-day change: ' + ordC(leC(cgAll, d[4])) + ' of ' + cgAll.length +
  ' · age: ' + ordC(leC(agAll, d[5])) + ' of ' + agAll.length +
  ' · share rank ' + (1 + R.rows.filter((r) => r[17] > d[17]).length) + ' of ' + R.rows.length +
  ' · value-if rank ' + (1 + R.rows.filter((r) => r[18] > d[18]).length) + ' of ' + R.rows.length +
  ' · rank range ' + R.rankRange[vedaRank - 1][0] + '–' + R.rankRange[vedaRank - 1][1] + ' of ' + R.rows.length + ' (200 seeded bootstrap refits)';
check('2-detail position line (percentiles + ranks, from the data)', dt.includes(posExpect), posExpect);
check('2-detail position definition is stated once', dt.includes('Position: TVL is a percentile') && dt.includes('ranks from the smallest') && dt.includes('ranks from the largest'));
const peerRows = await page.$$eval('#detail table', (ts) => { const t = ts.find((x) => x.querySelectorAll('thead th').length === 5); return t ? [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((d) => d.textContent.trim())) : []; });
check('2-detail peers table has 5 rows', peerRows.length === 5, peerRows.length + ' rows');
let peersOk = peerRows.length === 5;
for (const pr of peerRows) {
  const ft = R.fitTokens.find((t) => t[7] === pr[0].replace(/ \(.*\)$/, ''));
  if (!ft || pr[0] !== ft[7] + ' (' + ft[8] + ')' || fmt(ft[0]) !== pr[1] || fmt(ft[1]) !== pr[2] || (ft[1] / ft[0]).toFixed(2) !== pr[3] || fmt(M.predictSize(R.fit, ft[0])) !== pr[4]) peersOk = false;
}
check('2-detail peers are tokened protocols with matching TVL, cap, Cap/TVL and curve prediction', peersOk, peerRows.map((r) => r[0]).join(', '));
check('2-detail peers note says peers do not set the value', dt.includes('Peers do not set this row') && dt.includes('the curve does'));
// --- V4 G4: verdict/data pills carry a symbol (not colour alone); S tags boxed.
const verdChipClass = await page.$eval('#rows tr td:nth-child(10) .chip', (e) => e.className);
check('verdict pill carries a symbol class (not colour alone)', verdChipClass.split(' ').some((c) => ['vf', 'vm', 'vs'].includes(c)), verdChipClass);
// --- V5 P1: verdict pills render distinct glyphs (not colour alone). Read
// the glyphs at the aggressive scenario, where all three verdicts appear.
await page.goto(URL + '#sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
const glyphs = await page.evaluate(() => {
  const out = {};
  for (const [k, s] of [['FARM', '.vf'], ['MARGINAL', '.vm'], ['SKIP', '.vs']]) {
    const el = document.querySelector('#rows tr td:nth-child(10) .chip' + s);
    out[k] = el ? getComputedStyle(el, '::before').content : null;
  }
  return out;
});
check('verdict pills show distinct glyphs (● FARM, ◆ MARGINAL, ○ SKIP)', glyphs.FARM && glyphs.FARM.includes('●') && glyphs.MARGINAL && glyphs.MARGINAL.includes('◆') && glyphs.SKIP && glyphs.SKIP.includes('○'), JSON.stringify(glyphs));
await page.goto(URL + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
check('data-check cells are pills (213 rows)', (await page.$$('#rows tr td:nth-child(9) .chip')).length === 213);
check('snapshot figures in the plan carry a boxed S', (await page.$$('#detail .plan-table .stag')).length > 0);
check('snapshot figures in the breakdown carry a boxed S', (await page.$$('#detail dl .stag')).length > 0);
// --- F1 (V2-D): two drop-share rows with plain labels, no "break-even".
const neV = M.netEconomics(d, SC);
const feesPct = (neV.breakeven * 100).toFixed(1) + '%';
const netPct = (neV.breakevenNet * 100).toFixed(1) + '%';
check('2-detail shows the two drop-share rows, no break-even label', dt.includes('Drop share that covers fees') && dt.includes('Drop share for net zero') && !/break-even/i.test(dt));
check('2-detail drop-share rows match Node netEconomics (Veda)', dt.includes('Drop share that covers fees' + feesPct) && dt.includes('Drop share for net zero' + netPct), 'fees ' + feesPct + ' net-zero ' + netPct);
// --- V5 Q2: sensitivity grid — net for drop share x ticket, live from the
// same netEconomics; the current scenario cell is marked ●.
function moneyC(v) { const s = v < 0 ? '-' : ''; const x = Math.abs(v); return s + (x >= 1000 ? fmt(x) : '$' + x.toFixed(2)); }
const gridTables = await page.$$eval('#detail table', (ts) => { const t = ts.find((x) => { const h = x.querySelector('thead th'); return h && h.textContent.includes('Drop / ticket'); }); return t ? [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent.trim())) : []; });
let gridOk = gridTables.length === 3 && gridTables.every((r) => r.length === 5);
for (let i = 0; i < 3; i++) {
  const drop = [0.05, 0.10, 0.20][i];
  if (gridTables[i][0] !== Math.round(drop * 100) + '%') gridOk = false;
  for (let j = 0; j < 4; j++) {
    const tk = [200, 500, 2000, 5000][j];
    const g = M.netEconomics(d, { ticket: tk, drop: drop, tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime });
    const expect = (tk === SC.ticket && drop === SC.drop ? '● ' : '') + moneyC(g.net);
    if (gridTables[i][j + 1] !== expect) gridOk = false;
  }
}
check('2-detail sensitivity grid: 12 net values equal Node netEconomics, current cell marked', gridOk, JSON.stringify(gridTables));
check('2-detail sensitivity grid current cell equals the Net row', gridTables[1] && gridTables[1][3] === '● ' + moneyC(neV.net), gridTables[1] ? gridTables[1][3] : 'no grid');
// Net-zero identity for every row (Node): at the net-zero share the net is
// zero within a cent; at the fees share the drop equals the fees.
let beBad = 0, beDetail = '';
for (const a of R.rows) {
  const ne = M.netEconomics(a, SC);
  const dropAtNet = a[18] * ne.breakevenNet * SC.ticket / (a[3] + SC.ticket);
  const dropAtFees = a[18] * ne.breakeven * SC.ticket / (a[3] + SC.ticket);
  if (Math.abs(dropAtNet - ne.fees - ne.forgone) > 0.01 || Math.abs(dropAtFees - ne.fees) > 0.01) { beBad++; if (!beDetail) beDetail = a[0] + ' net@netzero=' + (dropAtNet - ne.fees - ne.forgone).toFixed(4) + ' drop@fees=' + dropAtFees.toFixed(4) + ' fees=' + ne.fees; }
}
check('net-zero share zeroes the net, fees share covers the fees (213 rows)', beBad === 0, beBad + ' bad' + (beDetail ? ' e.g. ' + beDetail : ''));
const dashSrcAll = ['index.html', 'app.js', 'app.css', 'model.js', '00-for-the-judge.md'].map((f) => readFileSync(OUT + '/dashboard/' + f, 'utf8')).join('\n');
const dataJsText = readFileSync(OUT + '/data.js', 'utf8');
check('no "break-even" label anywhere in the dashboard source or data.js (F1)', !/break-even/i.test(dashSrcAll) && !/break-even/i.test(dataJsText));
// --- F5 (V2-D): one TVL rounding, one S-tag convention, in the breakdown.
check('2-detail TVL rounding matches the plan', dt.includes(fmtPlan(d[3]) + ' S'));
check('2-detail breakdown tags the snapshot figures (7-day change, age)', dt.includes((d[4] >= 0 ? '+' : '') + d[4].toFixed(1) + '% S') && dt.includes(d[5] + 'd S'));
// --- F7 (V2-D): the range bar lives in the Range row, nowhere else.
check('2-detail range bar sits in the Range row, exactly one bar', (await page.$$('#detail dl .bar')).length === 1 && (await page.$$('#detail .bar')).length === 1);
check('2-detail shows nothing only to disclaim it', !dt.includes('shown, not used') && !dt.includes('does NOT multiply'));
check('2-detail data check complete, no confidence word', dt.includes('Data check') && dt.includes('complete') && !dt.includes('confidence: high'));
// V3 F4: the displayed plan has 9 steps; step 1 is the render-time verify
// step (slug from data.js, plain text, no URL); step 2 is data.js step 1.
const planRows = await page.$$eval('#detail .plan-table tbody tr', (rs) => rs.map((r) => r.textContent));
check('2-detail farm plan has 9 steps + total', planRows.length === 10);
check('2-detail verify step is first, names the DefiLlama slug', planRows[0].includes("Verify first: find 'veda' on DefiLlama") && planRows[0].includes('Veda'));
check('2-detail farm plan second step matches data.js', dt.includes(d[13][0].slice(0, 60)));
check('2-detail board.json implied agrees with data.js', boardBySlug['veda'].implied_value_usd === d[6]);
// A3 (V4 G3): OnRe's nearest-by-TVL peers must not list "Re" (same-project
// check: "re" is a word in "OnRe"). The peers table is the 5-column table.
await page.goto(URL + '#detail=onre');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const onrePeers = await page.$$eval('#detail table', (ts) => { const t = ts.find((x) => x.querySelectorAll('thead th').length === 5); return t ? [...t.querySelectorAll('tbody tr td:first-child')].map((d) => d.textContent.trim().replace(/ \(.*\)$/, '')) : []; });
check('OnRe peer list has 5 rows and omits "Re" (A3)', onrePeers.length === 5 && !onrePeers.includes('Re'), onrePeers.join(', '));

// --- 3-filtered.png: RWA + data check complete, 12 rows (filter mechanics).
await page.goto(URL + '#filter=RWA~~complete');
await page.waitForSelector('#rows tr');
const names = await page.$$eval('#rows tr td:nth-child(2)', (tds) => tds.map((t) => t.textContent.trim()));
const expect = R.rows.filter((a) => a[2] === 'RWA' && a[9] === 'complete').map((a) => a[1]);
check('3-filtered shows the 13 RWA+complete rows', names.length === 13 && expect.every((n) => names.some((t) => t.startsWith(n))), names.length + ' rows');
check('3-filtered result count says 13 of 213', (await page.textContent('#result-count')).includes('13 of 213'));
// Screenshot story (V2-C Part D): verdict MARGINAL + Risk Curators.
const margRiskCount = R.rows.filter((a) => a[2] === 'Risk Curators' && nodeVerdict(a) === 'MARGINAL').length;
await page.goto(URL + '#filter=Risk_Curators~~~~~MARGINAL');
await page.waitForSelector('#rows tr');
const namesMr = await page.$$eval('#rows tr td:nth-child(2)', (tds) => tds.map((t) => t.textContent.trim()));
const expectMr = R.rows.filter((a) => a[2] === 'Risk Curators' && nodeVerdict(a) === 'MARGINAL').map((a) => a[1]);
check('screenshot story shows the MARGINAL + Risk Curators rows', namesMr.length === margRiskCount && expectMr.every((n) => namesMr.some((t) => t.startsWith(n))), namesMr.length + ' rows, expected ' + margRiskCount);
check('screenshot story result count matches', (await page.textContent('#result-count')).includes(margRiskCount + ' of 213'));

// --- V5 Q1: export — CSV and JSON of the filtered board equal the table.
const ctx2 = await b.newContext({ acceptDownloads: true });
const pg2 = await ctx2.newPage();
pg2.on('pageerror', (e) => errors.push('export: ' + String(e)));
await pg2.goto(URL + '#filter=Risk_Curators~~~~~MARGINAL');
await pg2.waitForSelector('#rows tr');
const expTable = await pg2.$$eval('#rows tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((td) => td.textContent.trim())));
const [dlCsv] = await Promise.all([pg2.waitForEvent('download', { timeout: 10000 }), pg2.click('#exp-csv')]);
const csvPath = '/tmp/v5-consistency-export.csv';
await dlCsv.saveAs(csvPath);
const csvLines = readFileSync(csvPath, 'utf8').split('\n');
const csvMeta = csvLines.slice(0, 9);
const csvHeader = csvLines[9];
const csvData = csvLines.slice(10).filter((l) => l.trim());
let csvOk = csvMeta.some((l) => l.includes('snapshot: ' + R.as_of)) && csvMeta.some((l) => l.includes('model: M2+S3')) && csvMeta.some((l) => l.includes('seal: ' + R.seal)) && csvHeader === 'rank,slug,name,category,tvl,valueIf,implied,share,change7d,dataCheck,verdict,netPerHour,netZeroDrop' && csvData.length === expTable.length;
for (let i = 0; i < Math.min(5, expTable.length) && csvOk; i++) {
  const cells = csvData[i].split(',');
  if (cells[0] !== expTable[i][0].replace(/ [☆★]$/, '') || cells[2] !== expTable[i][1].replace(' ★', '') || parseFloat(cells[12]) !== parseFloat(expTable[i][11])) csvOk = false;
}
check('export CSV: metadata block + header + rows equal the filtered table', csvOk, csvData.length + ' rows, table ' + expTable.length);
const [dlJson] = await Promise.all([pg2.waitForEvent('download', { timeout: 10000 }), pg2.click('#exp-json')]);
const jsonPath = '/tmp/v5-consistency-export.json';
await dlJson.saveAs(jsonPath);
const expJson = JSON.parse(readFileSync(jsonPath, 'utf8'));
check('export JSON: metadata block + columns + rows equal the filtered table', expJson.meta && expJson.meta.snapshot === R.as_of && expJson.meta.model === 'M2+S3' && expJson.meta.seal === R.seal && Array.isArray(expJson.columns) && expJson.columns.length === 13 && expJson.columns[12] === 'netZeroDrop' && expJson.rows.length === expTable.length && String(expJson.rows[0][0]) === expTable[0][0].replace(/ [☆★]$/, '') && expJson.rows[0][12] === parseFloat(expTable[0][11]), expJson.rows.length + ' rows');
await ctx2.close();

// --- A1: every typed number in 00-for-the-judge.md matches data.js.
const judge = readFileSync(OUT + '/dashboard/00-for-the-judge.md', 'utf8');
const c = R.counts;
const excludedTotal = c.excluded.category + c.excluded.word + c.excluded.exchange + c.excluded.version;
check('judge note: 213 protocols', judge.includes(R.rows.length + ' protocols'));
check('judge note: snapshot as_of', judge.includes(R.as_of));
check('judge note: size-curve slope b = 0.39 (stated in the formula)', judge.includes('0.39 x ln(TVL') && Math.abs(R.fit.b - 0.39) < 0.01);
check('judge note: three numbers, implied = value x share', judge.includes('Implied value = value × share'));
check('judge note: live vs recorded with dagger and audit scripts', judge.includes('marked †') && judge.includes('tools/v8-partb.mjs') && judge.includes('tools/v2b-share.mjs'));
check('judge note: funnel numbers', [c.protocols, c.tokSet, c.protocols - c.tokSet, excludedTotal, c.heldOut, c.board].every((n) => judge.includes(String(n))) && judge.includes('Watchlist 40/40'));
const rwaCompleteCount = R.rows.filter((a) => a[2] === 'RWA' && a[9] === 'complete').length;
check('judge note: cohort average counts no-token protocols as zero (F4)', judge.includes('counting protocols that record no token as zero'));
check('judge note: no coverage measured for the product range (F4)', judge.includes('no coverage was measured for the product range itself'));
check('judge note: filtered row count', judge.includes('MARGINAL + Risk Curators: ' + margRiskCount + ' rows'), margRiskCount + ' rows (RWA + complete: ' + rwaCompleteCount + ')');
// Detail-row rule (V2-B1): highest top-15 row, data check complete, no disclosure, no extreme move.
const disclosures = ['bittensor-dtao', 'usdd'];
let detailRow = null;
for (let i = 0; i < 15; i++) {
  const a = R.rows[i];
  if (a[9] === 'complete' && !disclosures.includes(a[0]) && !(a[12] || '').includes('extreme-7d-move')) { detailRow = a; break; }
}
check('judge note: detail row matches the V2-B1 rule', detailRow !== null && judge.includes(detailRow[1] + ', rank ' + (R.rows.indexOf(detailRow) + 1)), detailRow ? detailRow[0] + ' rank ' + (R.rows.indexOf(detailRow) + 1) : 'none');
// --- A1: methodology parameters in index.html match model.js PARAMS and data.js.
const method = await page.$eval('#method', (e) => e.textContent);
const params = await page.evaluate(() => window.RadarModel.PARAMS);
check('methodology: size curve (OLS, slope below 1)', method.includes('ln(value if launches)') && method.includes('ordinary least squares') && R.fit.b < 1);
check('methodology: range is central 50% of leave-one-out residuals, times the share', method.includes('central 50%') && method.includes('leave-one-out') && method.includes('multiplied by the share'));
check('methodology: three numbers named plainly, implied = value x share', method.includes('Implied value (value × share)') && method.includes('Value if a token launches') && method.includes('Share of comparables that record a token'));
check('methodology: RULES sentence quoted (does not predict whether or when)', method.includes('does not predict whether or when a token is issued') && method.includes('what a token would be worth if the protocol'));
check('methodology: cohort average, counting no-token as zero', method.includes('cohort average') && method.includes('counting those that record no token as zero'));
check('methodology: range coverage measured for value-if only (D19)', method.includes('Coverage was measured for the value-if-launched range only') && method.includes('no coverage was measured for the product range itself'));
check('methodology: share is a cross-section, not a hazard', method.includes('cross-section, not a hazard') && method.includes('tracking date, not a launch date'));
check('methodology: data-check label replaces the confidence word', method.includes('data-check label instead of a confidence word'));
check('methodology: plan generator lives in model.js', method.includes('The generator lives in model.js'));
check('methodology: "records no token" used, NFA line present', method.includes('records no token') && method.includes('Not financial advice'));
check('methodology: cohort date matches PARAMS', method.includes(params.cohortDate));
check('methodology: extreme 7-day move 50% matches PARAMS', method.includes('at least 50%') && params.extremeMovePct === 50);
check('methodology: floor $50M matches data.js', method.includes('$50M') && R.floor === 50000000);

// --- Every ranked slug has a detail page; every link resolves.
let detailBad = 0;
for (const a of R.rows) {
  await page.goto(URL + '#detail=' + a[0]);
  try {
    await page.waitForFunction(() => !document.querySelector('#detail').hidden, null, { timeout: 3000 });
  } catch { detailBad++; continue; }
  const h2 = await page.$eval('#detail h2', (e) => e.textContent);
  if (!h2.includes(a[1])) detailBad++;
}
check('every ranked slug (213) has a detail page with the right name', detailBad === 0, detailBad + ' bad');
// Links: on the board, every row link opens its detail; on a detail, prev/next/back resolve.
await page.goto(URL);
await page.waitForSelector('#rows tr');
const hrefs = await page.$$eval('#rows a', (as) => as.slice(0, 10).map((a) => a.getAttribute('href')));
let linksOk = true;
for (const h of hrefs) {
  await page.goto(URL + h);
  try { await page.waitForFunction(() => !document.querySelector('#detail').hidden, null, { timeout: 3000 }); }
  catch { linksOk = false; }
}
check('first 10 board row links open their detail', linksOk);
await page.goto(URL + '#detail=usdd');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const navHrefs = await page.$$eval('#detail .nav a', (as) => as.map((a) => a.getAttribute('href')));
let navOk = navHrefs.length === 3;
for (const h of navHrefs) {
  await page.goto(URL + h);
  await page.waitForTimeout(300);
  const ok = h.startsWith('#detail=') ? await page.evaluate(() => !document.querySelector('#detail').hidden) : (await page.$$eval('#rows tr', (rs) => rs.length)) > 0;
  if (!ok) navOk = false;
}
check('detail prev/next/back links all resolve', navOk, navHrefs.join(' '));
// --- V7 M3: 00-for-the-judge.md — every named function exists in the built
// dashboard source, and every number stated equals the data (the Veda plan
// total is checked against the rendered detail page).
const judgeMd = readFileSync(OUT + '/dashboard/00-for-the-judge.md', 'utf8');
const appJsSrc = readFileSync(OUT + '/dashboard/app.js', 'utf8');
const modelJsSrc = readFileSync(OUT + '/dashboard/model.js', 'utf8');
const fnNames = [...judgeMd.matchAll(/`([A-Za-z_$][A-Za-z0-9_$]*)`/g)].map((m) => m[1]);
const missingFn = fnNames.filter((f) => !appJsSrc.includes(f) && !modelJsSrc.includes(f));
check('judge note names only functions that exist', missingFn.length === 0, fnNames.length + ' named, missing: ' + missingFn.join(','));
const vcJ = { FARM: 0, MARGINAL: 0, SKIP: 0 };
for (const a of R.rows) vcJ[M.netEconomics(a, SC).verdict]++;
const beta = R.shareFit.beta;
const judgeNums = [
  '213 protocols (pre-token rows)', 'Watchlist 40/40', R.as_of,
  'ranks 1-213', 'rank 1 $' + Math.round(R.rows[0][6] / 1e6) + 'M',
  'rank 213 $' + (R.rows[212][6] / 1e6).toFixed(2) + 'M', 'seal ' + R.seal,
  'ln(v)=' + R.fit.a.toFixed(2) + '+' + R.fit.b.toFixed(2) + ' x ln(TVL/$100M)',
  'OLS on ' + R.fit.n + ' tokens', 'logistic on ' + R.shareTokens.length,
  'beta years ' + beta[1].toFixed(2), 'ln TVL ' + beta[2].toFixed(2), 'growth ' + beta[3].toFixed(2),
  '416 tokened kept apart', '8 steps per row', '12 sortable columns',
  'MARGINAL + Risk Curators: 12 rows',
  '60% walk-forward (n=35)', '758', '416', '342', '128 removed', '0 held out', '213 ranked',
  'FARM ' + vcJ.FARM + ', MARGINAL ' + vcJ.MARGINAL + ', SKIP ' + vcJ.SKIP,
  "Implied value is this entry's claim, not a forecast",
];
const missingNum = judgeNums.filter((s) => !judgeMd.includes(s));
check('judge note numbers equal the data', missingNum.length === 0, missingNum.length + ' missing: ' + missingNum.join(' | '));
await page.goto(URL + '#detail=sentora-curator');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const detailTotal = await page.$eval('.plan-table tbody tr:last-child', (e) => e.textContent);
check('judge note detail-row plan total equals the rendered detail', judgeMd.includes('$1.65') && judgeMd.includes('185 min + 6 wk') && detailTotal.includes('$1.65') && detailTotal.includes('185 min + 6 wk'), detailTotal.replace(/\s+/g, ' ').trim());
// --- V8 Part F: F1–F13 blocks.
// F1 summary cards: live refit + live counts, share quality recorded.
const toksF = R.fitTokens.map((t) => ({ tvl: t[0], mcap: t[1], ageDays: t[2], slug: t[3], category: t[4], chg: t[5], nchains: t[6] }));
const looF = M.looStats(toksF);
const resF = looF.residuals.slice().sort((x, y) => x - y);
const wfF = M.wfCov(toksF, M.quantile(resF, 0.25), M.quantile(resF, 0.75), M.quantile(resF, 0.10), M.quantile(resF, 0.90));
await page.goto(URL);
await page.waitForSelector('#rows tr');
check('F1 summary: held-out miss + range honesty match the live refit', (await page.textContent('#sum-miss')).includes('×' + looF.m2.toFixed(2)) && (await page.textContent('#sum-miss')).includes('×' + wfF.med.toFixed(2)) && (await page.textContent('#sum-range')).includes(Math.round(wfF.cov50 * 100) + '%'));
check('F1 summary: share quality (Brier + AUC, recorded) + terms + FARM + watchlist', (await page.textContent('#sum-share')).includes('0.209') && (await page.textContent('#sum-share')).includes('0.723') && (await page.textContent('#sum-terms')).includes('M2') && (await page.textContent('#sum-terms')).includes('S3') && (await page.textContent('#sum-farm')).includes('94 of 213') && (await page.textContent('#sum-watch')).includes('40/40'));
check('F2: one sentence names TVL, 7-day growth and time with no token', (await page.textContent('#f2')).includes('TVL') && (await page.textContent('#f2')).includes('seven-day growth') && (await page.textContent('#f2')).includes('how long'));
// F3 exclusions: 172 tokened fail the screen; largest first, with reasons.
check('F3 exclusions: 172 tokened, 105 category / 65 version, largest first', (await page.textContent('#excl-note')).includes('172') && (await page.textContent('#excl-note')).includes('105 category') && (await page.textContent('#excl-note')).includes('65 version') && (await page.$eval('#excl-rows tr td', (td) => td.textContent)).includes('Binance CEX'));
check('F3 exclusions: 12 rows, each with a reason', (await page.$$('#excl-rows tr')).length === 12);
// F4 ledger: 758 rows, buckets sum to 758, search works.
await page.click('#tab-ledger');
await page.waitForSelector('#ledger-rows tr');
check('F4 ledger: 758 rows, buckets sum to 758 of 758 screened', (await page.textContent('#ledger-count')).includes('758 of 758') && (await page.textContent('#ledger-count')).includes('buckets sum to 758'));
await page.fill('#lq', 'veda');
await page.waitForFunction(() => document.querySelectorAll('#ledger-rows tr').length === 1);
check('F4 ledger search finds the one Veda row', (await page.$eval('#ledger-rows tr td', (td) => td.textContent)).includes('Veda'));
await page.fill('#lq', '');
await page.waitForFunction(() => document.querySelectorAll('#ledger-rows tr').length === 758);
await page.click('#tab-board');
// F5: default-change disclosure + near-FARM list.
check('F5 disclosure names the $500 → $2,000 default change, rule unchanged', (await page.textContent('#f5note')).includes('$500 → $2,000') && (await page.textContent('#f5note')).includes('verdict rule unchanged') && (await page.textContent('#f5note')).includes('FARM 94'));
const margByNph = R.rows.filter((a) => nodeVerdict(a) === 'MARGINAL').map((a) => [a, M.netEconomics(a, SC).netPerHour]).sort((x, y) => y[1] - x[1]);
const nfText = await page.textContent('#nearfarm');
check('F5 near-FARM: 8 rows, closest first, hurdle + gap named', (await page.$$('#nearfarm a')).length === 8 && nfText.includes(margByNph[0][0][1]) && nfText.includes('$10/h hurdle') && nfText.includes('short $' + (10 - margByNph[0][1]).toFixed(2) + '/h'));
check('F5 judge note discloses the changed default', judge.includes('V8 changed the default ticket $500 → $2,000'));
// F6 sliders: drop slider drives the scenario live, state in the hash, under 1s.
await page.$eval('#sc-drop-r', (el) => { el.value = '0.2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#scenario-line').textContent.includes('20%'));
const scMs = await page.evaluate(() => window.__scenarioMs);
check('F6 drop slider recomputes live in under 1s, state in the hash', scMs < 1000 && (await page.evaluate(() => location.hash)).includes('sc=2000~0.2'), scMs + 'ms');
await page.$eval('#sc-weeks-r', (el) => { el.value = '12'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#scenario-line').textContent.includes('12 weeks'));
await page.goto(URL + '#sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
check('F6 slider positions restore from the hash', (await page.$eval('#sc-drop-r', (e) => e.value)) === '0.2' && (await page.$eval('#sc-drop', (e) => e.value)) === '0.2' && (await page.$eval('#sc-weeks-r', (e) => e.value)) === '8');
await page.goto(URL);
await page.waitForSelector('#rows tr');
// F7 plan columns: When / What / Assumed cost / Assumed time / Transactions.
await page.goto(URL + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const planHeads = await page.$$eval('#detail .plan-table thead th', (ths) => ths.map((t) => t.textContent.trim()));
check('F7 plan columns: When, What, Assumed cost, Assumed time, Transactions', planHeads.join('|') === 'When|What|Assumed cost|Assumed time|Transactions');
const planCells = await page.$$eval('#detail .plan-table tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent.trim())));
check('F7 plan: weekly-repeat row + exit-trigger row labelled by week', planCells[6][0].startsWith('Weekly, wk 1–') && planCells[7][0].startsWith('After wk '));
const metaV = d[24], midV = (metaV[2] + metaV[3]) / 2;
let totTxV = 0;
for (const s of d[23]) totTxV += s[1] === 0 ? 0 : Math.round(s[1] / midV);
let txOk = planCells[9][4] === totTxV + ' tx';
for (let k = 0; k < 9; k++) { const s = k === 0 ? [0, 0, 0, 0] : d[23][k - 1]; if (planCells[k][4] !== (s[1] === 0 ? 0 : Math.round(s[1] / midV)) + ' tx') txOk = false; }
check('F7 plan transactions: per-step tx counts sum to the total', txOk, 'total ' + planCells[9][4] + ', expected ' + totTxV + ' tx');
// --- V9 Axis 3: farm-plan concreteness, verified by computation (all 213 rows).
// (a) Every plan's step fees sum to the displayed fee total, step tx counts
// sum to the displayed tx total, and step hands-on minutes sum to the
// minutes netEconomics divides by (meta[8]); netEconomics fees match too.
let planBad = 0, planDetail = '';
for (const a of R.rows) {
  const plan = a[23], meta = a[24], mid = (meta[2] + meta[3]) / 2;
  const feeSum = Math.round(plan.reduce((s, s2) => s + s2[1], 0) * 100) / 100;
  const minsSum = plan.reduce((s, s2) => s + s2[2], 0);
  const txSum = plan.reduce((s, s2) => s + (s2[1] === 0 ? 0 : Math.round(s2[1] / mid)), 0);
  const ne = M.netEconomics(a, SC);
  if (Math.abs(feeSum - meta[7]) > 1e-9 || minsSum !== meta[8] || Math.abs(ne.hours * 60 - meta[8]) > 1e-9 || Math.abs(ne.fees - meta[7]) > 1e-9) { planBad++; if (!planDetail) planDetail = a[0] + ' feeSum=' + feeSum + ' meta7=' + meta[7] + ' minsSum=' + minsSum + ' meta8=' + meta[8]; }
}
check('Axis 3 plan sums: fees, minutes and tx per plan match the totals on all 213 rows', planBad === 0, planBad + ' bad' + (planDetail ? ' e.g. ' + planDetail : ''));
// (b+c) Half-share stress (value-if halved) + net-zero trio, on 4 detail rows:
// net-zero ticket solves c*t^2 + (fees + c*T - V*d)*t + fees*T = 0 for the
// smallest positive root (c = tbill*weeks/52); net-zero horizon solves the
// forgone line. Plug-back identity in Node for all 213 rows first.
function trio(a) {
  const ne = M.netEconomics(a, SC);
  const h = a.slice(); h[18] = Math.round(a[18] / 2);
  const hs = M.netEconomics(h, SC);
  const cc = SC.tbill * SC.weeks / 52;
  const B = ne.fees + cc * a[3] - a[18] * SC.drop;
  const Dd = B * B - 4 * cc * ne.fees * a[3];
  let t0 = null;
  if (Dd >= 0 && cc > 0) {
    const r1 = (-B - Math.sqrt(Dd)) / (2 * cc), r2 = (-B + Math.sqrt(Dd)) / (2 * cc);
    const pos = [r1, r2].filter((x) => x > 0);
    if (pos.length) t0 = Math.min(...pos);
  }
  const w0 = ne.drop > ne.fees && SC.tbill > 0 ? (ne.drop - ne.fees) * 52 / (SC.ticket * SC.tbill) : null;
  return { hs, t0, w0, beNet: ne.breakevenNet };
}
let trioBad = 0, trioDetail = '', noTicket = 0, noHorizon = 0, stressFarm = 0;
for (const a of R.rows) {
  const t = trio(a);
  if (t.hs.verdict === 'FARM') stressFarm++;
  if (t.t0 === null) noTicket++;
  else if (Math.abs(M.netEconomics(a, { ...SC, ticket: t.t0 }).net) > 0.05) { trioBad++; if (!trioDetail) trioDetail = a[0] + ' t0=' + t.t0 + ' net=' + M.netEconomics(a, { ...SC, ticket: t.t0 }).net.toFixed(4); }
  if (t.w0 === null) noHorizon++;
  else if (Math.abs(M.netEconomics(a, { ...SC, weeks: t.w0 }).net) > 0.05) { trioBad++; if (!trioDetail) trioDetail = a[0] + ' w0=' + t.w0 + ' net=' + M.netEconomics(a, { ...SC, weeks: t.w0 }).net.toFixed(4); }
}
check('Axis 3 net-zero ticket/horizon plug back to net = 0 on all 213 rows', trioBad === 0, trioBad + ' bad' + (trioDetail ? ' e.g. ' + trioDetail : '') + '; no ticket ' + noTicket + ', no horizon ' + noHorizon + ', still FARM at half share ' + stressFarm);
for (const slug of ['veda', 'sentora-curator', 'monolith-market', 'hylo-protocol']) {
  const a = bySlug[slug];
  await page.goto(URL + '#detail=' + slug);
  await page.waitForFunction(() => !document.querySelector('#detail').hidden);
  const dtS = await page.$eval('#detail', (e) => e.textContent);
  const t = trio(a);
  const stressOk = dtS.includes('Half-share stress (share × 0.5): net ' + moneyC(t.hs.net) + ', verdict ' + t.hs.verdict);
  const trioOk = dtS.includes('Net-zero: ticket ' + (t.t0 === null ? 'none' : moneyC(t.t0)) + ' · horizon ' + (t.w0 === null ? 'none' : t.w0.toFixed(1)) + ' weeks · drop ' + (t.beNet * 100).toFixed(1) + '%');
  check('Axis 3 ' + slug + ' detail shows the half-share stress + net-zero trio from Node', stressOk && trioOk, 'stress ' + stressOk + ', trio ' + trioOk);
  // (d) Sensitivity grid on the same detail row: all 12 cells equal Node.
  const gT = await page.$$eval('#detail table', (ts) => { const tb = ts.find((x) => { const hh = x.querySelector('thead th'); return hh && hh.textContent.includes('Drop / ticket'); }); return tb ? [...tb.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c2) => c2.textContent.trim())) : []; });
  let gOk = gT.length === 3;
  for (let i = 0; i < 3 && gOk; i++) for (let j = 0; j < 4; j++) {
    const g = M.netEconomics(a, { ticket: [200, 500, 2000, 5000][j], drop: [0.05, 0.10, 0.20][i], tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime });
    if (gT[i][j + 1] !== (([200, 500, 2000, 5000][j] === SC.ticket && [0.05, 0.10, 0.20][i] === SC.drop ? '● ' : '') + moneyC(g.net))) gOk = false;
  }
  check('Axis 3 ' + slug + ' sensitivity grid: 12 cells equal Node netEconomics', gOk);
}
// (e) Aggregate panel: near-FARM list + basket totals equal Node (F5/F10).
const nfNode = R.rows.filter((a) => nodeVerdict(a) === 'MARGINAL').map((a) => [a, M.netEconomics(a, SC).netPerHour]).sort((x, y) => y[1] - x[1]).slice(0, 8);
await page.goto(URL);
await page.waitForSelector('#rows tr');
const nfLinks = await page.$$eval('#nearfarm a', (as) => as.map((a) => a.getAttribute('href')));
check('Axis 3 aggregate: near-FARM list is the 8 closest MARGINAL rows by net/hour', nfLinks.length === 8 && nfNode.every((x, i) => nfLinks[i] === '#detail=' + x[0][0]), nfLinks.join(','));
// --- V9 Axis 4: dashboard function — pins, tab sorts, Scenario Lab re-rank,
// full-board export (the filtered export is checked above in V5 Q1).
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.click('#rows tr:nth-child(1) .pin');
await page.waitForFunction(() => document.querySelectorAll('#pins table tbody tr').length === 1);
await page.click('#rows tr:nth-child(2) .pin');
await page.waitForFunction(() => document.querySelectorAll('#pins table tbody tr').length === 2);
const pinRows = await page.$$eval('#pins table tbody tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent.trim())));
const pinOk = pinRows.length === 2 && pinRows[0][0] === R.rows[0][1] && pinRows[1][0] === R.rows[1][1] && pinRows[0][7].includes('/h') && pinRows[0][8].includes('min +') && pinRows[0][1] === fmt(R.rows[0][18]) && pinRows[0][2] === fmt(R.rows[0][6]);
check('Axis 4 pins: two pinned rows compare side by side (value-if, implied, verdict, net/hour, plan)', pinOk, JSON.stringify(pinRows));
await page.click('#rows tr:nth-child(1) .pin');
await page.waitForFunction(() => document.querySelectorAll('#pins table tbody tr').length === 1);
check('Axis 4 pins: unpinning removes the row from the comparison', (await page.$$('#pins table tbody tr')).length === 1);
await page.click('#rows tr:nth-child(2) .pin');
await page.waitForFunction(() => document.querySelector('#pins').textContent === '');
check('Axis 4 pins: unpinning the last row clears the comparison', (await page.$eval('#pins', (e) => e.textContent)) === '');
// Tab sorts: trades by TVL desc puts the largest TVL first; ledger by Bucket
// puts the first bucket alphabetically first; a second click reverses.
await page.click('#tab-trades');
await page.waitForSelector('#trades-rows tr');
await page.click('#trades thead button[data-k="2"]');
await page.waitForTimeout(150);
const trFirst = await page.$eval('#trades-rows tr td:nth-child(3)', (td) => td.textContent.trim());
const trMax = fmt(Math.max(...R.tokened.map((t) => t[2])));
check('Axis 4 trades sort: TVL desc puts the largest TVL first', trFirst === trMax, trFirst + ' vs ' + trMax);
await page.click('#trades thead button[data-k="2"]');
await page.waitForTimeout(150);
const trFirstAsc = await page.$eval('#trades-rows tr td:nth-child(3)', (td) => td.textContent.trim());
const trMin = fmt(Math.min(...R.tokened.map((t) => t[2])));
check('Axis 4 trades sort: second click reverses to the smallest TVL first', trFirstAsc === trMin, trFirstAsc + ' vs ' + trMin);
await page.click('#tab-ledger');
await page.waitForSelector('#ledger-rows tr');
await page.click('#ledger thead button[data-k="2"]');
await page.waitForTimeout(150);
const ledFirst = await page.$eval('#ledger-rows tr td:nth-child(2)', (td) => td.textContent.trim());
const ledBuckets = [...new Set(R.ledger.map((L) => L[2]))].sort();
check('Axis 4 ledger sort: Bucket asc puts the first bucket first', ledFirst === ledBuckets[0], ledFirst + ' vs ' + ledBuckets[0]);
await page.click('#tab-board');
// Scenario Lab re-rank: with the board sorted by net/hour, moving the drop
// slider to 20% re-sorts the board live (first row = new top net/hour) and
// the recompute stays under 1s.
await page.goto(URL + '#filter=~~~~~MARGINAL~~nethour~-1');
await page.waitForSelector('#rows tr');
const topBefore = await page.$eval('#rows tr td span', (e) => e.textContent.trim());
await page.$eval('#sc-drop-r', (el) => { el.value = '0.2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.waitForFunction(() => document.querySelector('#scenario-line').textContent.includes('20%'));
const scMs2 = await page.evaluate(() => window.__scenarioMs);
const marg20 = R.rows.filter((a) => M.netEconomics(a, { ...SC, drop: 0.20 }).verdict === 'MARGINAL').map((a) => [a, M.netEconomics(a, { ...SC, drop: 0.20 }).netPerHour]).sort((x, y) => y[1] - x[1]);
const topAfter = await page.$eval('#rows tr td span', (e) => e.textContent.trim());
check('Axis 4 Scenario Lab re-ranks live: top net/hour row follows the 20% drop slider', topAfter === String(R.rows.indexOf(marg20[0][0]) + 1), 'before ' + topBefore + ', after ' + topAfter + ', expected ' + (R.rows.indexOf(marg20[0][0]) + 1));
check('Axis 4 Scenario Lab recompute under 1s at 20% drop', scMs2 < 1000, scMs2 + 'ms');
await page.goto(URL);
await page.waitForSelector('#rows tr');
// Full-board export: 213 rows, first and last rows match the table.
const ctx3 = await b.newContext({ acceptDownloads: true });
const pg3 = await ctx3.newPage();
pg3.on('pageerror', (e) => errors.push('export213: ' + String(e)));
await pg3.goto(URL);
await pg3.waitForSelector('#rows tr');
const fullTable = await pg3.$$eval('#rows tr', (rs) => rs.map((r) => [...r.querySelectorAll('td')].map((td) => td.textContent.trim())));
const [dlFull] = await Promise.all([pg3.waitForEvent('download', { timeout: 10000 }), pg3.click('#exp-csv')]);
await dlFull.saveAs('/tmp/v9-consistency-export213.csv');
const fullCsv = readFileSync('/tmp/v9-consistency-export213.csv', 'utf8').split('\n');
const fullData = fullCsv.slice(10).filter((l) => l.trim());
let fullOk = fullData.length === 213;
if (fullOk) {
  const f0 = fullData[0].split(','), fL = fullData[212].split(',');
  fullOk = f0[0] === fullTable[0][0].replace(/ [☆★]$/, '') && f0[2] === fullTable[0][1].replace(' ★', '') && fL[0] === fullTable[212][0].replace(/ [☆★]$/, '') && fL[2] === fullTable[212][1].replace(' ★', '');
}
check('Axis 4 export: full board CSV has 213 rows, first + last match the table', fullOk, fullData.length + ' rows');
await ctx3.close();
// F8 rank ranges: 213 rows, each contains its rank; board title shows it.
check('F8 rank ranges: 213 rows, each contains its rank', R.rankRange.length === 213 && R.rankRange.every((rr, i) => rr[0] <= i + 1 && i + 1 <= rr[1]));
await page.goto(URL);
await page.waitForSelector('#rows tr');
check('F8 board rank cell carries the bootstrap rank range in its title', (await page.$eval('#rows tr td span', (e) => e.getAttribute('title'))).includes('Rank range ' + R.rankRange[0][0] + '–' + R.rankRange[0][1]));
// F9 why-not-FARM: failing hurdle + smallest flipping change; FARM rows: none.
const firstMarg = R.rows.find((a) => nodeVerdict(a) === 'MARGINAL');
await page.goto(URL + '#detail=' + firstMarg[0]);
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const dtM = await page.$eval('#detail', (e) => e.textContent);
let flipExp = '';
for (const [nm, sc2] of [['drop 15%', { ...SC, drop: 0.15 }], ['drop 20%', { ...SC, drop: 0.20 }], ['ticket $5,000', { ...SC, ticket: 5000 }], ['4 weeks', { ...SC, weeks: 4 }]]) {
  if (M.netEconomics(firstMarg, sc2).verdict === 'FARM') { flipExp = nm; break; }
}
check('F9 why-not-FARM names the failing hurdle + the smallest flipping change', dtM.includes('fails net/hour ≥ $10') && (flipExp ? dtM.includes('flips to FARM at ' + flipExp) : dtM.includes('no single change flips it')), 'expected flip: ' + (flipExp || 'none'));
const firstFarm = R.rows.find((a) => nodeVerdict(a) === 'FARM');
await page.goto(URL + '#detail=' + firstFarm[0]);
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
check('F9 FARM rows carry no why-not', !(await page.$eval('#detail', (e) => e.textContent)).includes('fails net/hour'));
// F10 basket: greedy picks + totals equal Node.
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.fill('#bk-budget', '10000');
await page.fill('#bk-hours', '3');
await page.click('#bk-go');
await page.waitForFunction(() => document.querySelector('#bk-out').textContent.length > 0);
const bkText = await page.textContent('#bk-out');
const byNph = R.rows.map((a) => [a, M.netEconomics(a, SC)]).sort((x, y) => y[1].netPerHour - x[1].netPerHour);
let bSpent = 0, bHrs = 0, bFees = 0, bNet = 0; const bPick = [];
for (const [a, ne] of byNph) {
  if (ne.netPerHour <= 0) continue;
  if (bSpent + SC.ticket + ne.fees > 10000 || bHrs + ne.hours > 24) continue;
  bPick.push(a); bSpent += SC.ticket + ne.fees; bHrs += ne.hours; bFees += ne.fees; bNet += ne.net;
}
const bChains = [...new Set(bPick.flatMap((a) => a[16]))].sort().join(', ');
check('F10 basket: greedy picks + totals equal Node', bkText.includes(bPick.length + ' rows:') && bkText.includes('total hours ' + bHrs.toFixed(1)) && bkText.includes('fees ' + moneyC(bFees)) && bkText.includes('net ' + moneyC(bNet)) && bkText.includes('chains: ' + bChains), bPick.length + ' rows, hours ' + bHrs.toFixed(1));
// F11 calibration chart: 20 bars, heights match the V9 audit's recorded
// held-out 5-fold bins (10 equal-count bins) within 2px; the heading marks
// the chart recorded (†), not live.
check('F11 calibration chart: 20 bars (predicted + observed, 10 bins)', (await page.$$('#calib svg rect')).length === 20);
check('F11 calibration heading marks the chart held-out 5-fold, recorded', (await page.$eval('#calib h3', (e) => e.textContent)).includes('held-out 5-fold'));
const V9B = JSON.parse(readFileSync(PROJ + '/v9-partb.json', 'utf8'));
const binsC = V9B.calibration.bins;
const heights = await page.$$eval('#calib svg rect', (rs) => rs.map((r) => parseFloat(r.getAttribute('height'))));
const binNs = await page.$$eval('#calib svg text', (ts) => ts.map((t) => t.textContent.trim()));
let calOk = true;
binsC.forEach((b, j) => {
  if (Math.abs(heights[j * 2] - Math.trunc(b.meanPred * 90)) > 2 || Math.abs(heights[j * 2 + 1] - Math.trunc(b.observed * 90)) > 2) calOk = false;
  if (binNs[j] !== String(b.n)) calOk = false;
});
check('F11 calibration bars + bin counts match the V9 audit held-out bins within 2px', calOk);
// F13 visual pass: header band + pills underline as well as fill.
check('F13 header band has a 2px accent border', (await page.$eval('header', (e) => getComputedStyle(e).borderBottomWidth)) === '2px');
check('F13 filled pills underline as well as fill (not colour alone)', (await page.$eval('#chips .chip.on', (e) => getComputedStyle(e).textDecorationLine)).includes('underline'));
check('no page errors during consistency run', errors.length === 0, errors.join(' | '));
await b.close();
console.log(fails.length ? '\n' + fails.length + ' FAILURES' : '\nALL CONSISTENCY CHECKS PASSED');
process.exit(fails.length ? 1 : 0);
