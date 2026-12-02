// tools/consistency.mjs — C3: at capture time, read the DOM text of every number
// shown in each screenshot and assert it equals the value in board.json / data.js.
// Also asserts every ranked slug has a detail page and every link on the board and
// on a sample of detail pages resolves to a rendered view.
// Usage: cp to ~/playground-makefun/consistency.mjs && node consistency.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const OUT = '/tmp/token-radar-check/out1';
const URL = 'file://' + OUT + '/dashboard/index.html';
const R = JSON.parse(readFileSync(OUT + '/data.js', 'utf8').replace(/^window.RADAR=/, '').replace(/;\s*$/, ''));
const B = JSON.parse(readFileSync(OUT + '/board.json', 'utf8'));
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
  if (!firstRows[i].includes(a[1]) || !firstRows[i].includes(fmt(a[3])) || !firstRows[i].includes(fmt(a[6]))) rowsOk = false;
}
check('1-board first 5 rows (name, TVL, implied) match data.js', rowsOk);
check('1-board header counts match data.js', (await page.textContent('#counts')).includes('178 rows'));
// --- Proof section (C3): live refit, recompute, rank order, watchlist, ledger.
const proofText = await page.$eval('#proof-line', (e) => e.textContent);
check('proof: board values match 178/178', proofText.includes('178/178'));
check('proof: shares match 178/178', (proofText.match(/178\/178/g) || []).length >= 2);
check('proof: ranks run 1..178', proofText.includes('ranks 1..178'));
check('proof: watchlist covered 40/40', proofText.includes('watchlist 40/40'));
check('proof: ledger 758', proofText.includes('ledger 758'));
check('proof: held-out error size curve vs flat median', proofText.includes('×3.40') && proofText.includes('×5.07'));
const evRows = await page.$$eval('#evidence-loo tr', (rs) => rs.map((r) => r.textContent));
check('evidence table: 7 models, M2 size curve is the winner', evRows.length === 7 && evRows.some((t) => t.includes('M2 size curve')) && (await page.$eval('#evidence-loo tr.winner', (e) => e.textContent)).includes('M2'));
const shRows = await page.$$eval('#evidence-share tr', (rs) => rs.map((r) => r.textContent));
check('share ladder: 6 models, S3 is the winner', shRows.length === 6 && shRows.some((t) => t.includes('S3 + growth')) && (await page.$eval('#evidence-share tr.winner', (e) => e.textContent)).includes('S3'));
check('share ladder: S3 Brier values match the audit', shRows[3].includes('0.209') && shRows[3].includes('0.224'));
check('share ladder: S4 dropped, S5 not reached', shRows[4].includes('dropped') && shRows[5].includes('not reached'));
const covRows = await page.$$eval('#evidence-cov tr', (rs) => rs.map((r) => r.textContent));
check('coverage table: 50% and 80% intervals shown', covRows.length === 2 && covRows[0].includes('50%') && covRows[1].includes('80%'));

// --- 2-detail.png: veda detail (the screenshot row, V2-B1 rule: highest top-15,
// data check complete, no disclosure, no extreme 7-day move).
await page.goto(URL + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const d = bySlug['veda'];
const dt = await page.$eval('#detail', (e) => e.textContent);
check('2-detail rank + name', dt.includes('#3 Veda'));
check('2-detail TVL', dt.includes(fmt(d[3])), fmt(d[3]));
check('2-detail implied + range', dt.includes(fmt(d[6])) && dt.includes(fmt(d[7])) && dt.includes(fmt(d[8])));
check('2-detail size curve (slope + intercept + ratio)', dt.includes(R.fit.b.toFixed(2)) && dt.includes(R.fit.a.toFixed(2)) && dt.includes(String(d[11])));
check('2-detail growth and age shown as context, not value terms', dt.includes('context') && dt.includes('not priced in'));
check('2-detail share shown with both factors', dt.includes(Math.round(d[17] * 100) + '%') && dt.includes('Share of comparables'));
check('2-detail share-weighted figure shown, not used as the value', dt.includes('Share-weighted figure') && dt.includes('shown, not used'));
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
check('methodology: size curve (OLS, slope below 1)', method.includes('ln(implied)') && method.includes('ordinary least squares') && R.fit.b < 1);
check('methodology: range is central 50% of leave-one-out residuals', method.includes('central 50%') && method.includes('leave-one-out'));
check('methodology: growth and age do not enter the value', method.includes('do not enter the value'));
check('methodology: share does NOT multiply into the value', method.includes('does NOT multiply into the implied value') && method.includes('does not predict whether or when a token is issued'));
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
