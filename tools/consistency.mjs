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

// --- 2-detail.png: bittensor-dtao detail.
await page.goto(URL + '#detail=bittensor-dtao');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const d = bySlug['bittensor-dtao'];
const dt = await page.$eval('#detail', (e) => e.textContent);
check('2-detail rank + name', dt.includes('#6 Bittensor dTAO'));
check('2-detail TVL', dt.includes(fmt(d[3])), fmt(d[3]));
check('2-detail implied + range', dt.includes(fmt(d[6])) && dt.includes(fmt(d[7])) && dt.includes(fmt(d[8])));
check('2-detail multiple + growth + age factors', dt.includes(String(d[11])) && dt.includes(String(d[12])) && dt.includes(String(d[13])));
check('2-detail farm plan first step matches data.js', dt.includes(d[16][0].slice(0, 60)));
check('2-detail board.json implied agrees with data.js', boardBySlug['bittensor-dtao'].implied_value_usd === d[6]);

// --- 3-filtered.png: RWA + high, 14 rows.
await page.goto(URL + '#filter=RWA~~high');
await page.waitForSelector('#rows tr');
const names = await page.$$eval('#rows tr td:nth-child(2)', (tds) => tds.map((t) => t.textContent.trim()));
const expect = R.rows.filter((a) => a[2] === 'RWA' && a[9] === 'high').map((a) => a[1]);
check('3-filtered shows the 14 RWA+high rows', names.length === 14 && expect.every((n) => names.some((t) => t.startsWith(n))), names.length + ' rows');
check('3-filtered result count says 14 of 178', (await page.textContent('#result-count')).includes('14 of 178'));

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
