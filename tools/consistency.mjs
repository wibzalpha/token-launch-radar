// tools/consistency.mjs — C3: at capture time, read the DOM text of every number
// shown in each screenshot and assert it equals the value in board.json / data.js.
// Also asserts every ranked slug has a detail page and every link on the board and
// on a sample of detail pages resolves to a rendered view.
// Usage: cp to ~/playground-makefun/consistency.mjs && node consistency.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const OUT = '/tmp/token-radar-check/out1';
const URL = 'file://' + OUT + '/dashboard/index.html';
const PROJ = '/home/hatch/workspace/proyek/token-radar-01';
const R = JSON.parse(readFileSync(OUT + '/data.js', 'utf8').replace(/^window.RADAR=/, '').replace(/;\s*$/, ''));
const B = JSON.parse(readFileSync(OUT + '/board.json', 'utf8'));
const AUDIT = JSON.parse(readFileSync(PROJ + '/v2-audit.json', 'utf8'));
const SHARE_AUDIT = JSON.parse(readFileSync(PROJ + '/v2b-share.json', 'utf8'));
const bySlug = {};
for (const r of R.rows) bySlug[r[0]] = r;
const boardBySlug = {};
for (const r of B.rows) boardBySlug[r.slug] = r;
function fmt(n) { if (n >= 1e9) return '$' + (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B'; if (n >= 1e6) return '$' + Math.round(n / 1e6) + 'M'; return '$' + Math.round(n / 1e3) + 'K'; }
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
check('1-board funnel shows 758/416/342/144/20/178', ['758', '416', '342', '144', '20', '178'].every((n) => funnel.includes(n)));
check('1-board coverage 40/40', (await page.textContent('#coverage')).includes('40/40'));
const topCards = await page.$$eval('.topcard', (cs) => cs.map((c) => c.textContent));
let topOk = topCards.length === 10;
for (let i = 0; i < 10; i++) {
  const a = R.rows[i];
  if (!topCards[i].includes(a[1]) || !topCards[i].includes(fmt(a[6]))) topOk = false;
}
check('1-board Top 10 names + implied values match data.js', topOk);
const firstRows = await page.$$eval('#rows tr', (rs) => rs.slice(0, 5).map((r) => r.textContent));
let rowsOk = true;
for (let i = 0; i < 5; i++) {
  const a = R.rows[i];
  if (!firstRows[i].includes(a[1]) || !firstRows[i].includes(fmt(a[3])) || !firstRows[i].includes(fmt(a[18])) || !firstRows[i].includes(fmt(a[6]))) rowsOk = false;
}
check('1-board first 5 rows (name, TVL, value-if, implied) match data.js', rowsOk);
check('1-board header counts match data.js', (await page.textContent('#counts')).includes('178 rows'));
// --- Proof section (C3): live refit, recompute, rank order, watchlist, ledger.
const proofText = await page.$eval('#proof-line', (e) => e.textContent);
check('proof: board values match 178/178', proofText.includes('178/178'));
check('proof: shares match 178/178', (proofText.match(/178\/178/g) || []).length >= 2);
check('proof: ranks run 1..178', proofText.includes('ranks 1..178'));
check('proof: watchlist covered 40/40', proofText.includes('watchlist 40/40'));
check('proof: ledger 758', proofText.includes('ledger 758'));
check('proof: held-out error size curve vs flat median', proofText.includes('×3.40') && proofText.includes('×5.07'));
const refitM = proofText.match(/refit ([\d.]+)s/);
check('proof: live refit time shown and under 3s', refitM !== null && parseFloat(refitM[1]) < 3, refitM ? refitM[1] + 's' : 'no time shown');
check('evidence heading says live refit except marked cells', (await page.textContent('#evidence-h')).includes('live refit') && (await page.textContent('#evidence-h')).includes('†'));
const evSection = await page.$eval('#evidence', (e) => e.textContent);
check('evidence section never claims "every number" is live', !/every number/i.test(evSection));
check('evidence legend names both audit scripts', evSection.includes('tools/v2-audit.mjs') && evSection.includes('tools/v2b-share.mjs'));
const evRows = await page.$$eval('#evidence-loo tr', (rs) => rs.map((r) => r.textContent));
check('evidence table: 7 models, M2 size curve is the winner', evRows.length === 7 && evRows.some((t) => t.includes('M2 size curve')) && (await page.$eval('#evidence-loo tr.winner', (e) => e.textContent)).includes('M2'));
// A1 live vs recorded (value ladder): M1/M2 LOO are live and equal Node's
// loo (R.loo); M0/M3-M6 are recorded and equal the audit JSON, marked †.
const looKeys = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
let valLiveOk = evRows[1].includes('×' + R.loo.m1.toFixed(2)) && evRows[2].includes('×' + R.loo.m2.toFixed(2)) && !evRows[1].includes('†') && !evRows[2].includes('†');
let valRecOk = true;
for (const idx of [0, 3, 4, 5, 6]) {
  const k = looKeys[idx];
  // The page carries the audit values rounded to 3 decimals (AUDIT_EVIDENCE),
  // so compare numerically within 0.01, not by 2-decimal strings (5.035
  // prints as 5.04 while the full-precision audit 5.0348 prints as 5.03).
  const nums = evRows[idx].match(/×([\d.]+)/g).map((s) => parseFloat(s.slice(1)));
  if (nums.length !== 2 || Math.abs(nums[0] - AUDIT.looErr[k]) >= 0.01 || Math.abs(nums[1] - AUDIT.wfErr[k]) >= 0.01 || !evRows[idx].includes('†')) valRecOk = false;
}
check('value ladder: M1/M2 live and equal Node loo, no dagger', valLiveOk, 'M1 ' + R.loo.m1.toFixed(2) + ' M2 ' + R.loo.m2.toFixed(2));
check('value ladder: M0/M3-M6 recorded, equal the audit, marked †', valRecOk);
const shRows = await page.$$eval('#evidence-share tr', (rs) => rs.map((r) => r.textContent));
check('share ladder: 6 models, S3 is the winner', shRows.length === 6 && shRows.some((t) => t.includes('S3 + growth')) && (await page.$eval('#evidence-share tr.winner', (e) => e.textContent)).includes('S3'));
check('share ladder: S3 Brier values match the audit', shRows[3].includes('0.209') && shRows[3].includes('0.224'));
check('share ladder: S4 dropped, S5 not reached', shRows[4].includes('dropped') && shRows[5].includes('not reached'));
// A1 live vs recorded (share ladder): S0-S3 CV/WF are live and equal the
// audit Brier to 3 decimals; S4-S5 are recorded, marked †; every Sign cell
// is recorded (bootstrap), marked †.
let shLiveOk = true;
for (let s = 0; s <= 3; s++) {
  if (!shRows[s].includes(SHARE_AUDIT.cv[s].brier.toFixed(3)) || !shRows[s].includes(SHARE_AUDIT.wf[s].brier.toFixed(3))) shLiveOk = false;
  const cells = shRows[s].split('\t');
  if (shRows[s].slice(0, shRows[s].indexOf('/100') > 0 ? shRows[s].indexOf('/100') : shRows[s].length).includes('†')) shLiveOk = false;
}
check('share ladder: S0-S3 live Brier equal the audit to 3 decimals, no dagger on CV/WF', shLiveOk);
let shRecOk = true;
for (let s = 4; s <= 5; s++) {
  if (!shRows[s].includes(SHARE_AUDIT.cv[s].brier.toFixed(3)) || !shRows[s].includes(SHARE_AUDIT.wf[s].brier.toFixed(3)) || !shRows[s].includes('†')) shRecOk = false;
}
check('share ladder: S4-S5 recorded, equal the audit, marked †', shRecOk);
let signOk = true;
for (let s = 1; s <= 5; s++) {
  if (!shRows[s].includes(SHARE_AUDIT.boot[s].same + '/100†')) signOk = false;
}
check('share ladder: every Sign count recorded from the audit, marked †', signOk);
const covRows = await page.$$eval('#evidence-cov tr', (rs) => rs.map((r) => r.textContent));
check('coverage table: 50% and 80% intervals shown', covRows.length === 2 && covRows[0].includes('50%') && covRows[1].includes('80%'));

// --- 2-detail.png: veda detail (the screenshot row, V2-B1 rule: highest top-15,
// data check complete, no disclosure, no extreme 7-day move).
await page.goto(URL + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const d = bySlug['veda'];
const vedaRank = R.rows.indexOf(d) + 1;
const dt = await page.$eval('#detail', (e) => e.textContent);
check('2-detail rank + name', dt.includes('#' + vedaRank + ' Veda'), 'rank ' + vedaRank);
check('2-detail TVL', dt.includes(fmt(d[3])), fmt(d[3]));
check('2-detail value-if, implied + range', dt.includes(fmt(d[18])) && dt.includes(fmt(d[6])) && dt.includes(fmt(d[7])) && dt.includes(fmt(d[8])));
check('2-detail size curve (slope + intercept + ratio)', dt.includes(R.fit.b.toFixed(2)) && dt.includes(R.fit.a.toFixed(2)) && dt.includes(String(d[11])));
check('2-detail share with coefficients and per-term held-out Brier', dt.includes('Share of comparables') && dt.includes('Brier fell in both tests') && dt.includes('0.249') && dt.includes('0.209'));
check('2-detail share uncertainty from the bootstrap', dt.includes('Share uncertainty') && dt.includes('±') && dt.includes('100 seeded bootstrap refits'));
check('2-detail implied = value x share, cohort average', dt.includes('Implied value') && dt.includes(fmt(d[18]) + ' × ' + Math.round(d[17] * 100) + '%') && dt.includes('cohort average'));
check('2-detail range wording (D19: coverage measured for value-if only)', dt.includes('Coverage was measured for the value-if-launched range only') && dt.includes('No coverage was measured for the product range itself'));
check('2-detail shows nothing only to disclaim it', !dt.includes('shown, not used') && !dt.includes('does NOT multiply'));
check('2-detail data check complete, no confidence word', dt.includes('Data check') && dt.includes('complete') && !dt.includes('confidence: high'));
check('2-detail farm plan first step matches data.js', dt.includes(d[13][0].slice(0, 60)));
check('2-detail board.json implied agrees with data.js', boardBySlug['veda'].implied_value_usd === d[6]);
// A3: OnRe's detail must not list "Re" as a comparable peer (same-project check).
await page.goto(URL + '#detail=onre');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const onreText = await page.$eval('#detail', (e) => e.textContent);
check('OnRe peer list omits "Re" (A3)', !onreText.includes('Re — mcap'), onreText.includes('Re — mcap') ? 'Re still listed' : 'Re omitted');

// --- 3-filtered.png: RWA + data check complete, 12 rows.
await page.goto(URL + '#filter=RWA~~complete');
await page.waitForSelector('#rows tr');
const names = await page.$$eval('#rows tr td:nth-child(2)', (tds) => tds.map((t) => t.textContent.trim()));
const expect = R.rows.filter((a) => a[2] === 'RWA' && a[9] === 'complete').map((a) => a[1]);
check('3-filtered shows the 12 RWA+complete rows', names.length === 12 && expect.every((n) => names.some((t) => t.startsWith(n))), names.length + ' rows');
check('3-filtered result count says 12 of 178', (await page.textContent('#result-count')).includes('12 of 178'));

// --- A1: every typed number in 00-for-the-judge.md matches data.js.
const judge = readFileSync(OUT + '/dashboard/00-for-the-judge.md', 'utf8');
const c = R.counts;
const excludedTotal = c.excluded.category + c.excluded.word + c.excluded.exchange + c.excluded.version;
check('judge note: 178 protocols', judge.includes(R.rows.length + ' protocols'));
check('judge note: snapshot as_of', judge.includes(R.as_of));
check('judge note: size-curve slope b = 0.52', judge.includes('b = 0.52') && Math.abs(R.fit.b - 0.52) < 0.01);
check('judge note: three numbers, implied = value x share', judge.includes('Implied value = value × share'));
check('judge note: live vs recorded with dagger and audit scripts', judge.includes('marked †') && judge.includes('tools/v2-audit.mjs') && judge.includes('tools/v2b-share.mjs'));
check('judge note: funnel numbers', [c.protocols, c.tokSet, c.protocols - c.tokSet, excludedTotal, c.heldOut, c.board].every((n) => judge.includes(String(n))) && judge.includes('Watchlist 40/40'));
const rwaCompleteCount = R.rows.filter((a) => a[2] === 'RWA' && a[9] === 'complete').length;
check('judge note: filtered row count', judge.includes('RWA + data complete: ' + rwaCompleteCount + ' rows'), rwaCompleteCount + ' rows');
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
check('methodology: farm plans live in tools/playbooks.mjs', method.includes('tools/playbooks.mjs'));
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
check('every ranked slug (178) has a detail page with the right name', detailBad === 0, detailBad + ' bad');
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
check('no page errors during consistency run', errors.length === 0, errors.join(' | '));
await b.close();
console.log(fails.length ? '\n' + fails.length + ' FAILURES' : '\nALL CONSISTENCY CHECKS PASSED');
process.exit(fails.length ? 1 : 0);
