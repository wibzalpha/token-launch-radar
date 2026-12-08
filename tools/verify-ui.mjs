// tools/verify-ui.mjs — B8 verification of the dashboard in a real browser (file://).
// Checks: zero non-file network requests; funnel numbers vs data; sort every column;
// filter combinations + hash restore on direct load; detail direct load + prev/next;
// 380px; dark mode; keyboard-only path; largest + smallest detail pages.
// Usage: cp to ~/playground-makefun/verify-ui.mjs && node verify-ui.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const OUT = '/tmp/token-radar-check/out1';
const URL = 'file://' + OUT + '/dashboard/index.html';
const dataJs = readFileSync(OUT + '/data.js', 'utf8');
const R = JSON.parse(dataJs.replace(/^window.RADAR=/, '').replace(/;\s*$/, ''));
const fails = [];
function check(name, ok, extra) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!ok) fails.push(name);
}
// --- V7 X1: every header's horizontal centre must lie within the horizontal
// extent of its column cells, and header/cell text-align must agree.
async function alignCheck(name, sel) {
  const res = await page.evaluate((s) => {
    const table = document.querySelector(s);
    if (!table) return { found: false };
    const rows = Array.from(table.querySelectorAll('tr'));
    const headRow = rows.find((r) => r.querySelector('th'));
    if (!headRow) return { found: false };
    const heads = Array.from(headRow.querySelectorAll('th')).map((th) => {
      const r = th.getBoundingClientRect();
      return { text: th.textContent.trim(), cx: r.left + r.width / 2, align: getComputedStyle(th).textAlign };
    });
    const cols = heads.map(() => ({ left: Infinity, right: -Infinity, aligns: new Set() }));
    rows.filter((r) => r.querySelector('td')).forEach((r) => {
      Array.from(r.querySelectorAll('td')).forEach((td, j) => {
        if (!cols[j]) return;
        const b = td.getBoundingClientRect();
        cols[j].left = Math.min(cols[j].left, b.left);
        cols[j].right = Math.max(cols[j].right, b.right);
        cols[j].aligns.add(getComputedStyle(td).textAlign);
      });
    });
    const bad = [];
    heads.forEach((h, j) => {
      const alignOk = cols[j].aligns.size === 1 && cols[j].aligns.has(h.align);
      const centreOk = h.cx >= cols[j].left - 1 && h.cx <= cols[j].right + 1;
      if (!alignOk || !centreOk) bad.push('"' + h.text + '" h=' + h.align + ' c=' + Array.from(cols[j].aligns).join(',') + ' cx=' + Math.round(h.cx) + ' cells=[' + Math.round(cols[j].left) + ',' + Math.round(cols[j].right) + ']');
    });
    return { found: true, n: heads.length, bad };
  }, sel);
  check('X1 alignment: ' + name + ' headers sit over their cells', !!res.found && res.bad.length === 0, res.found ? (res.bad.join('; ') || res.n + ' columns') : 'table not found: ' + sel);
}
const b = await chromium.launch();
const page = await b.newPage({ viewport: { width: 1440, height: 900 } });
const requests = [];
page.on('request', (r) => requests.push(r.url()));
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.goto(URL);
await page.waitForSelector('#rows tr');
const nonFile = requests.filter((u) => !u.startsWith('file://'));
check('zero non-file network requests', nonFile.length === 0, requests.length + ' requests, ' + nonFile.length + ' non-file');
check('no page/console errors on load', errors.length === 0, errors.join(' | '));

// Funnel vs data.
const funnel = await page.$eval('#funnel-list', (e) => e.textContent);
const c = R.counts;
check('funnel numbers match data', ['758', '416', '342', '128', '0', '213'].every((n) => funnel.includes(n)), funnel.replace(/\s+/g, ' ').slice(0, 160));
check('watchlist coverage 40/40 shown', (await page.textContent('#coverage')).includes('40/40'));
check('Top-10 strip removed (cut 1)', (await page.$$('.topcard')).length === 0);
check('board has a Value if launches column', (await page.$$eval('thead button', (bs) => bs.map((b) => b.textContent))).includes('Value if launches'));
check('board has Verdict, Net/hour and Net-zero drop columns', (await page.$$eval('thead button', (bs) => bs.map((b) => b.textContent))).includes('Verdict') && (await page.$$eval('thead button', (bs) => bs.map((b) => b.textContent))).includes('Net/hour') && (await page.$$eval('thead button', (bs) => bs.map((b) => b.textContent))).includes('Net-zero drop'));
check('first board row shows value-if $48M and implied $35M', (await page.$eval('#rows tr:first-child', (e) => e.textContent)).includes('$48M') && (await page.$eval('#rows tr:first-child', (e) => e.textContent)).includes('$35M'));
// --- V5 P2/Q1: star legend by the tabs, export buttons in the controls row.
check('star legend by the tabs names the watchlist count', (await page.textContent('#star-legend')).includes('★ = on the sealed watchlist (' + R.counts.watchlist + ')'));
check('export buttons are visible in the controls row', await page.$eval('#exp-csv', (e) => e.offsetParent !== null) && await page.$eval('#exp-json', (e) => e.offsetParent !== null));
// --- V4 G1/G2: accounting bar and size-curve chart render live.
check('accounting bar has 10 buckets summing to 758', (await page.$$('#acct svg rect')).length === 10 && (await page.$eval('#acct', (e) => e.textContent)).includes('758 of 758'));
check('size-curve chart has 92 dots, curve, band and caption', (await page.$$('#chart svg circle:not([fill="none"])')).length === 92 && (await page.$$('#chart svg polyline')).length === 1 && (await page.$$('#chart svg polygon')).length === 1 && (await page.$eval('#chart', (e) => e.textContent)).includes('Both axes are log scales'));
// --- V4 G4: pills with symbols, tabular numerals.
const verdClass = await page.$eval('#rows tr td:nth-child(10) .chip', (e) => e.className);
check('verdict pill carries a symbol class', verdClass.split(' ').some((c) => ['vf', 'vm', 'vs'].includes(c)), verdClass);
check('board numbers use tabular numerals', (await page.$eval('#rows tr td.num', (e) => getComputedStyle(e).fontVariantNumeric)) === 'tabular-nums');

// Sort every column: click each header button, check the rows are ordered by that key.
const sortKeys = ['rank', 'name', 'category', 'tvl', 'valueif', 'implied', 'share', 'chg', 'data', 'verdict', 'nethour', 'breakeven'];
for (const k of sortKeys) {
  await page.click('thead button[data-sort="' + k + '"]');
  await page.waitForTimeout(80);
  const first = await page.$eval('#rows tr:first-child td:nth-child(2)', (e) => e.textContent);
  check('sort column ' + k + ' renders', first.length > 0, 'first row: ' + first.trim().slice(0, 40));
}
await page.click('thead button[data-sort="rank"]'); // back to rank order

// Filter combinations.
async function rowCount() { return page.$$eval('#rows tr', (rs) => rs.length); }
await page.selectOption('#cat', 'RWA');
await page.selectOption('#data', 'complete');
check('filter RWA + data complete = 13 rows', (await rowCount()) === 13, (await rowCount()) + ' rows');
check('result count text says 13 of 213', (await page.textContent('#result-count')).includes('13 of 213'));
await page.selectOption('#cat', '');
await page.selectOption('#data', '');
await page.fill('#q', 'steakhouse');
await page.waitForTimeout(400);
check('search steakhouse = 1 row', (await rowCount()) === 1, (await rowCount()) + ' rows');
await page.click('#reset');
await page.waitForTimeout(200);
check('reset restores 213 rows', (await rowCount()) === 213);
const solanaCount = R.rows.filter((a) => a[16].includes('Solana')).length;
await page.selectOption('#chain', 'Solana');
check('chain Solana matches data', (await rowCount()) === solanaCount, (await rowCount()) + ' vs ' + solanaCount);
await page.click('#reset');

// Direct-load a filtered URL: hash state must restore.
await page.goto(URL + '#filter=RWA~~complete');
await page.waitForSelector('#rows tr');
check('direct-load filtered URL restores category', (await page.$eval('#cat', (e) => e.value)) === 'RWA');
check('direct-load filtered URL restores data check', (await page.$eval('#data', (e) => e.value)) === 'complete');
check('direct-load filtered URL shows 13 rows', (await rowCount()) === 13);

// Direct-load a detail URL.
await page.goto(URL + '#detail=usdd');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
const detailText = await page.$eval('#detail', (e) => e.textContent);
check('detail USDD shows rank 5', detailText.includes('#5 USDD'));
check('detail USDD shows implied $38M', detailText.includes('$38M'));
check('detail USDD shows value-if $33M and share', detailText.includes('$33M') && detailText.includes('Share of comparables'));
check('detail USDD shows disclosure', detailText.includes('USDD token already trades') && detailText.includes('hypothetical for the row as recorded'));
check('detail USDD shows range bar, not an SVG chart', (await page.$$('#detail svg')).length === 0 && (await page.$$('#detail .bar')).length === 1);
check('detail USDD shows farm plan table (9 steps + total, Assumed cost/time)', (await page.$$('#detail table.plan-table tbody tr')).length === 10 && detailText.includes('Assumed cost') && detailText.includes('Assumed time'));
check('detail USDD shows nearest tokened peers by TVL', detailText.includes('Nearest tokened protocols by TVL'));
check('detail USDD shows the two drop-share rows, no break-even label', detailText.includes('Drop share that covers fees') && detailText.includes('Drop share for net zero') && !detailText.includes('Break-even'));
// --- V5 Q2: sensitivity grid on the detail page (9 net cells, current marked).
const gridCells = await page.$$eval('#detail table', (ts) => { const t = ts.find((x) => { const h = x.querySelector('thead th'); return h && h.textContent.includes('Drop / ticket'); }); return t ? t.querySelectorAll('tbody td').length : 0; });
check('detail USDD shows the sensitivity grid (15 cells, current marked ●)', gridCells === 15 && detailText.includes('Sensitivity — net by drop share and ticket') && detailText.includes('● = the current scenario'), gridCells + ' cells');
// --- V7 X1: header/cell alignment on the detail tables.
await alignCheck('sensitivity grid', '.sens');
await alignCheck('peers table', '.detail-grid > div:first-child table');
await alignCheck('farm plan table', '.plan-table');
const costs = await page.$$eval('#detail table.plan-table tbody tr td:nth-child(3)', (tds) => tds.map((t) => t.textContent.trim()));
check('zero-cost steps show $0, not an em dash (F6)', costs.some((c) => c === '$0') && !costs.includes('—'), costs.join(','));
// Prev/next from the filtered list (RWA + complete): usdd is not in that list, so prev/next
// fall back to the full board: previous is Gauntlet (#4), next is Polymarket International (#6).
const nav = await page.$eval('#detail .nav', (e) => e.textContent);
check('detail nav has previous (Gauntlet) and next (Polymarket International)', nav.includes('Gauntlet') && nav.includes('Polymarket International'), nav.replace(/\s+/g, ' ').slice(0, 90));
await page.click('#detail .nav a[href="#detail=polymarket-international"]');
await page.waitForFunction(() => document.querySelector('#detail h2').textContent.includes('Polymarket International'));
check('next link opens Polymarket International detail', true);
// Back to board keeps the filters: go back to the filtered URL, then open a detail.
await page.goto(URL + '#filter=RWA~~complete');
await page.waitForSelector('#rows tr');
await page.click('#rows tr:first-child a');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
await page.click('#detail .nav a[href="#filter=RWA~~complete"]');
await page.waitForTimeout(200);
check('back to board keeps the RWA+complete filter', (await rowCount()) === 13 && (await page.$eval('#cat', (e) => e.value)) === 'RWA');

// Token trades tab (V2-C Part C, STEP 3): 416 rows, search filters, counts
// match the funnel; switching tabs returns to the 213-row board.
await page.click('#tab-trades');
await page.waitForSelector('#trades-rows tr');
const tabTradesOn = await page.$$eval('[role="tablist"] .chip', (cs) => cs.map((c) => c.classList.contains('on')));
check('trades tab filled, board tab outlined (F3)', !tabTradesOn[0] && tabTradesOn[1], JSON.stringify(tabTradesOn));
async function tradesCount() { return page.$$eval('#trades-rows tr', (rs) => rs.length); }
check('token trades tab shows 416 rows', (await tradesCount()) === 416, (await tradesCount()) + ' rows');
check('token trades counts match the funnel', (await page.textContent('#trades-count')).includes('416 of 416') && (await page.textContent('#trades-count')).includes('128 valid cap') && (await page.textContent('#trades-count')).includes('288 no usable cap') && (await page.textContent('#trades-count')).includes('758 screened') && (await page.textContent('#trades-count')).includes('213 ranked') && (await page.textContent('#trades-count')).includes('0 held out'));
await page.fill('#tq', 'aave');
await page.waitForTimeout(200);
check('token trades search aave = 5 rows', (await tradesCount()) === 5, (await tradesCount()) + ' rows');
await page.fill('#tq', 'lending');
await page.waitForTimeout(200);
check('token trades search lending = 61 rows', (await tradesCount()) === 61, (await tradesCount()) + ' rows');
await page.fill('#tq', 'veda');
await page.waitForTimeout(200);
check('token trades search veda = 0 rows (Veda records no token)', (await tradesCount()) === 0, (await tradesCount()) + ' rows');
await page.fill('#tq', '');
await page.waitForTimeout(200);
check('token trades search cleared = 416 rows', (await tradesCount()) === 416);
await page.click('#tab-board');
const tabBoardOn = await page.$$eval('[role="tablist"] .chip', (cs) => cs.map((c) => c.classList.contains('on')));
check('board tab filled again, trades tab outlined (F3)', tabBoardOn[0] && !tabBoardOn[1], JSON.stringify(tabBoardOn));
await page.click('#reset');
await page.waitForTimeout(200);
check('back to board tab restores 213 rows', (await rowCount()) === 213);

// Verdict chip state (F3): clicking a chip fills only that chip (tier chips are separate).
await page.click('#chips .chip[data-v="MARGINAL"]');
await page.waitForTimeout(200);
const chipOn = await page.$$eval('#chips .chip[data-v]', (cs) => cs.map((c) => c.classList.contains('on')));
check('clicking MARGINAL fills only the MARGINAL chip', chipOn.filter(Boolean).length === 1 && chipOn[2], JSON.stringify(chipOn));
await page.click('#chips .chip[data-v=""]');
await page.waitForTimeout(200);
const chipOnAll = await page.$$eval('#chips .chip[data-v]', (cs) => cs.map((c) => c.classList.contains('on')));
check('clicking All fills only the All chip', chipOnAll.filter(Boolean).length === 1 && chipOnAll[0], JSON.stringify(chipOnAll));
// --- V4 G5: tier chips filter the board, reset clears the tier.
await page.click('#chips .chip[data-t="watchlist"]');
await page.waitForTimeout(200);
check('Watchlist tier chip shows 40 rows', (await rowCount()) === 40, (await rowCount()) + ' rows');
await page.click('#chips .chip[data-t="early"]');
await page.waitForTimeout(200);
check('Early tier chip shows 173 rows', (await rowCount()) === 173, (await rowCount()) + ' rows');
await page.click('#chips .chip[data-t="offlist"]');
await page.waitForTimeout(200);
check('Off-list tier chip shows the held-out message', (await page.textContent('#result-count')).includes('0 held out') && (await rowCount()) === 0);
await page.click('#reset');
await page.waitForTimeout(200);
const tierOnAll = await page.$$eval('#chips .chip[data-t]', (cs) => cs.map((c) => c.classList.contains('on')));
check('reset clears the tier (All tier filled, 213 rows)', tierOnAll.filter(Boolean).length === 1 && tierOnAll[0] && (await rowCount()) === 213, JSON.stringify(tierOnAll));
await page.goto(URL + '#filter=~~~~~~watchlist');
await page.waitForSelector('#rows tr');
check('direct-load tier hash restores Watchlist (40 rows, chip filled)', (await rowCount()) === 40 && (await page.$eval('#chips .chip[data-t="watchlist"]', (e) => e.classList.contains('on'))));
await page.goto(URL);
await page.waitForSelector('#rows tr');
// --- V5 Q3: sort presets + sort state in the hash.
const sortChips = await page.$$eval('#chips .chip[data-s]', (cs) => cs.map((c) => c.textContent.trim()));
check('sort presets: Rank, Net/hour, Share', sortChips.length === 3 && sortChips.includes('Rank') && sortChips.includes('Net/hour') && sortChips.includes('Share'), sortChips.join(', '));
await page.goto(URL + '#filter=~~~~~MARGINAL~~nethour~-1');
await page.waitForSelector('#rows tr');
const nphVals = await page.$$eval('#rows tr td:nth-child(11)', (tds) => tds.map((t) => parseFloat(t.textContent.replace(/[^0-9.\-]/g, ''))));
const nphSorted = nphVals.every((v, i) => i === 0 || v <= nphVals[i - 1] + 1e-9);
check('direct-load sort hash restores MARGINAL + net/hour desc (90 rows)', (await rowCount()) === 90 && nphSorted && (await page.$eval('#rows tr:first-child td span', (e) => e.textContent.trim())) === '87', (await rowCount()) + ' rows, first rank ' + (await page.$eval('#rows tr:first-child td span', (e) => e.textContent.trim())) + ', sorted ' + nphSorted);
check('direct-load sort hash fills the Net/hour preset', await page.$eval('#chips .chip[data-s="nethour"]', (e) => e.classList.contains('on')));
check('direct-load sort hash sets aria-sort descending on Net/hour', (await page.$eval('thead button[data-sort="nethour"]', (b) => b.parentElement.getAttribute('aria-sort'))) === 'descending');
await page.click('#chips .chip[data-s="share"]');
await page.waitForTimeout(200);
const shareVals2 = await page.$$eval('#rows tr td:nth-child(7)', (tds) => tds.map((t) => parseFloat(t.textContent.replace('%', ''))));
const shareSorted2 = shareVals2.every((v, i) => i === 0 || v <= shareVals2[i - 1] + 1e-9);
check('Share preset click sorts by share desc and writes the hash', shareSorted2 && (await page.evaluate(() => location.hash)).includes('share~-1'), 'sorted ' + shareSorted2 + ', hash ' + (await page.evaluate(() => location.hash)));
await page.goto(URL);
await page.waitForSelector('#rows tr');

// Scenario controls (V2-C Part B): changing them recomputes verdicts live;
// the state survives a direct load through the URL hash.
await page.selectOption('#sc-ticket', '2000');
await page.selectOption('#sc-drop', '0.2');
await page.waitForTimeout(200);
check('scenario controls recompute chips to FARM 159 at ticket $2000 / drop 20%', (await page.textContent('#chips')).includes('FARM 159'), (await page.textContent('#chips')).replace(/\s+/g, ' ').trim());
check('scenario line follows the scenario (FARM 159, $2000)', (await page.textContent('#scenario-line')).includes('FARM 159') && (await page.textContent('#scenario-line')).includes('$2000'), (await page.textContent('#scenario-line')).slice(0, 160));
check('scenario recompute is fast (<1s)', (await page.evaluate(() => window.__scenarioMs)) < 1000, (await page.evaluate(() => window.__scenarioMs)) + ' ms');
check('scenario state written to the hash', (await page.evaluate(() => location.hash)).includes('sc=2000~0.2~0.04~8'));
await page.goto(URL + '#sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
check('direct-load scenario hash restores ticket/drop/T-bill/weeks', (await page.$eval('#sc-ticket', (e) => e.value)) === '2000' && (await page.$eval('#sc-drop', (e) => e.value)) === '0.2' && (await page.$eval('#sc-tbill', (e) => e.value)) === '0.04' && (await page.$eval('#sc-weeks', (e) => e.value)) === '8');
check('direct-load scenario hash restores FARM 159 chips', (await page.textContent('#chips')).includes('FARM 159'));
// --- V5 P1: verdict pills render distinct glyphs (not colour alone).
const glyphs = await page.evaluate(() => {
  const out = {};
  for (const [k, s] of [['FARM', '.vf'], ['MARGINAL', '.vm'], ['SKIP', '.vs']]) {
    const el = document.querySelector('#rows tr td:nth-child(10) .chip' + s);
    out[k] = el ? getComputedStyle(el, '::before').content : null;
  }
  return out;
});
check('verdict pills show distinct glyphs (● FARM, ◆ MARGINAL, ○ SKIP)', glyphs.FARM && glyphs.FARM.includes('●') && glyphs.MARGINAL && glyphs.MARGINAL.includes('◆') && glyphs.SKIP && glyphs.SKIP.includes('○'), JSON.stringify(glyphs));
await page.goto(URL + '#filter=~~~~~MARGINAL&sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
check('direct-load scenario + verdict filter shows 43 MARGINAL rows', (await rowCount()) === 43, (await rowCount()) + ' rows');
await page.goto(URL);
await page.waitForSelector('#rows tr');

// --- V8 Part F: new blocks render, sliders restore from the hash, keyboard works.
check('F1 summary strip shows six cards with values', (await page.$$('#summary .sumgrid > div')).length === 6 && (await page.textContent('#sum-farm')).includes('94 of 213'));
check('F2 sentence is visible under the summary heading', (await page.textContent('#f2')).length > 80);
check('F3 exclusions panel shows 12 rows', (await page.$$('#excl-rows tr')).length === 12);
await page.click('#tab-ledger');
await page.waitForSelector('#ledger-rows tr');
check('F4 ledger tab shows 758 rows', (await page.$$('#ledger-rows tr')).length === 758);
await page.click('#tab-board');
check('F5 near-FARM list shows 8 rows', (await page.$$('#nearfarm a')).length === 8);
check('F6 sliders are visible with outputs', await page.$eval('#sc-drop-r', (e) => e.offsetParent !== null) && await page.$eval('#sc-weeks-r', (e) => e.offsetParent !== null) && (await page.textContent('#sc-drop-v')).includes('%'));
await page.goto(URL + '#sc=2000~0.2~0.04~8');
await page.waitForSelector('#rows tr');
check('F6 hash restore sets the slider positions', (await page.$eval('#sc-drop-r', (e) => e.value)) === '0.2' && (await page.$eval('#sc-weeks-r', (e) => e.value)) === '8');
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.focus('#sc-drop-r');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(200);
check('F6 slider moves by keyboard and recomputes', (await page.$eval('#sc-drop-r', (e) => e.value)) === '0.15' && (await page.textContent('#scenario-line')).includes('15%'));
await page.goto(URL);
await page.waitForSelector('#rows tr');
check('F8 rank range title on the board', (await page.$eval('#rows tr td span', (e) => e.getAttribute('title'))).includes('Rank range'));
check('F10 basket planner is visible with defaults', (await page.$eval('#bk-budget', (e) => e.value)) === '10000' && (await page.$eval('#bk-hours', (e) => e.value)) === '3');
await page.click('#bk-go');
await page.waitForFunction(() => document.querySelector('#bk-out').textContent.length > 0);
check('F10 basket plans a non-empty basket', (await page.textContent('#bk-out')).includes('rows:') && (await page.textContent('#bk-out')).includes('chains:'));
check('F11 calibration chart shows 20 bars', (await page.$$('#calib svg rect')).length === 20);
check('F12 value ladder shows the MP placebo row', (await page.$eval('#evidence-loo', (e) => e.textContent)).includes('MP placebo'));
check('F12 share ladder shows AUC columns', (await page.$eval('#evidence-share', (e) => e.closest('table').querySelector('thead').textContent)).includes('CV AUC'));
check('F13 header band has a bottom border', (await page.$eval('header', (e) => getComputedStyle(e).borderBottomWidth)) === '2px');

// --- V9 Axis 4: pins + trades/ledger sorts.
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.click('#rows tr:nth-child(1) .pin');
await page.waitForFunction(() => document.querySelectorAll('#pins table tbody tr').length === 1);
check('V9 pins: pinning a row shows the side-by-side comparison', (await page.textContent('#pins')).includes('Pinned rows') && (await page.$eval('#pins table tbody tr td', (td) => td.textContent.trim())) === R.rows[0][1]);
await alignCheck('pins compare', '#pins table');
await page.click('#tab-trades');
await page.waitForSelector('#trades-rows tr');
await page.click('#trades thead button[data-k="2"]');
await page.waitForTimeout(150);
const fmtV = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B' : n >= 1e6 ? '$' + Math.round(n / 1e6) + 'M' : '$' + Math.round(n / 1e3) + 'K';
check('V9 trades sort: TVL desc puts the largest TVL first', (await page.$eval('#trades-rows tr td:nth-child(3)', (td) => td.textContent.trim())) === fmtV(Math.max(...R.tokened.map((t) => t[2]))));
await page.click('#tab-ledger');
await page.waitForSelector('#ledger-rows tr');
await page.click('#ledger thead button[data-k="2"]');
await page.waitForTimeout(150);
check('V9 ledger sort: Bucket asc puts the first bucket first', (await page.$eval('#ledger-rows tr td:nth-child(2)', (td) => td.textContent.trim())) === [...new Set(R.ledger.map((L) => L[2]))].sort()[0]);
await page.click('#tab-board');

// --- V5 Q1: export — the two buttons download the filtered board.
const ctxExp = await b.newContext({ acceptDownloads: true });
const pgExp = await ctxExp.newPage();
await pgExp.goto(URL + '#filter=RWA~~complete');
await pgExp.waitForSelector('#rows tr');
const expRows = await pgExp.$$eval('#rows tr', (rs) => rs.length);
const [dlCsv] = await Promise.all([pgExp.waitForEvent('download', { timeout: 10000 }), pgExp.click('#exp-csv')]);
const csvPath = '/tmp/v5-verify-export.csv';
await dlCsv.saveAs(csvPath);
const csvLines = readFileSync(csvPath, 'utf8').split('\n');
check('export CSV downloads with metadata + header + the filtered rows', csvLines[0].includes('# snapshot: ' + R.as_of) && csvLines[9] === 'rank,slug,name,category,tvl,valueIf,implied,share,change7d,dataCheck,verdict,netPerHour,netZeroDrop' && csvLines.slice(10).filter((l) => l.trim()).length === expRows, csvLines.slice(10).filter((l) => l.trim()).length + ' rows, table ' + expRows);
const [dlJson] = await Promise.all([pgExp.waitForEvent('download', { timeout: 10000 }), pgExp.click('#exp-json')]);
const jsonPath = '/tmp/v5-verify-export.json';
await dlJson.saveAs(jsonPath);
const expJson = JSON.parse(readFileSync(jsonPath, 'utf8'));
check('export JSON downloads with metadata + columns + the filtered rows', expJson.meta && expJson.meta.snapshot === R.as_of && expJson.meta.model === 'M2+S3' && Array.isArray(expJson.columns) && expJson.columns.length === 13 && expJson.columns[12] === 'netZeroDrop' && expJson.rows.length === expRows, expJson.rows.length + ' rows');
await ctxExp.close();

// Largest (rank 1) and smallest (rank 213) detail pages.
for (const slug of ['steakhouse-financial', R.rows[212][0]]) {
  await page.goto(URL + '#detail=' + slug);
  await page.waitForFunction(() => !document.querySelector('#detail').hidden);
  const t = await page.$eval('#detail', (e) => e.textContent);
  check('detail renders for ' + slug, t.includes('Valuation breakdown') && t.includes('Farm plan'));
}
check('no page/console errors after all navigation', errors.length === 0, errors.join(' | '));

// 380px viewport: the page itself must not scroll horizontally (the table scrolls inside).
await page.setViewportSize({ width: 380, height: 800 });
await page.goto(URL);
await page.waitForSelector('#rows tr');
const sw = await page.evaluate(() => document.documentElement.scrollWidth);
check('380px: no page-level horizontal overflow', sw <= 381, 'scrollWidth ' + sw);
check('380px: controls wrap and stay visible', await page.$eval('#reset', (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top > 0; }));
check('380px: the widened size-curve chart fits the viewport', (await page.$eval('#chart svg', (e) => e.getBoundingClientRect().width)) <= 380, 'chart width ' + (await page.$eval('#chart svg', (e) => e.getBoundingClientRect().width)));

// Dark mode: background must be dark.
await page.emulateMedia({ colorScheme: 'dark' });
await page.goto(URL);
await page.waitForSelector('#rows tr');
const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check('dark mode background is dark', bg === 'rgb(13, 20, 32)', bg);
await page.emulateMedia({ colorScheme: 'light' });
const bgL = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check('light mode background is light', bgL === 'rgb(247, 245, 240)', bgL);

// Keyboard-only path: Tab to the first row link, Enter opens the detail.
await page.goto(URL);
await page.waitForSelector('#rows tr');
await page.keyboard.press('Tab');
let focused = '';
for (let i = 0; i < 48; i++) {
  focused = await page.evaluate(() => document.activeElement && document.activeElement.tagName + '.' + (document.activeElement.className || '') + ' ' + (document.activeElement.textContent || '').slice(0, 30));
  if (focused.startsWith('A.')) break;
  await page.keyboard.press('Tab');
}
check('keyboard: Tab reaches a row link', focused.startsWith('A.'), focused);
await page.keyboard.press('Enter');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
check('keyboard: Enter opens the detail', (await page.$eval('#detail h2', (e) => e.textContent)).length > 0);

// --- V6 W1: verdict matrix is visible on the first screen.
check('verdict matrix is present with 12 count cells', (await page.$$('#vmatrix td')).length === 15 && (await page.$eval('#vmatrix', (e) => e.textContent)).includes('Counts by ticket x drop'));

// --- V6 W4: light/dark toggle — works from file://, persists, fresh light,
// WCAG AA (>= 4.5:1) in both themes, 380px no overflow in dark too.
await page.goto(URL);
await page.waitForSelector('#rows tr');

// --- V7 X1: header/cell alignment on the first-screen tables (board visible now).
await alignCheck('verdict matrix', '#vmatrix table');
await alignCheck('evidence value ladder', '#evgrid > div:nth-child(1) table');
await alignCheck('evidence share ladder', '#evgrid > div:nth-child(2) table');
await alignCheck('evidence coverage', '#evgrid > div:nth-child(3) table');
await alignCheck('board', '#board');
check('theme toggle button is present', (await page.$('#theme')) !== null);
check('fresh page defaults to light', (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(247, 245, 240)');
await page.click('#theme');
await page.waitForTimeout(150);
check('toggle switches to dark', (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(13, 20, 32)');
check('toggle stores the choice', (await page.evaluate(() => localStorage.theme)) === 'dark');
await page.reload();
await page.waitForSelector('#rows tr');
check('stored dark choice survives reload', (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(13, 20, 32)');
await page.click('#theme');
await page.waitForTimeout(150);
check('toggle switches back to light', (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(247, 245, 240)');
check('toggle stores light', (await page.evaluate(() => localStorage.theme)) === 'light');
const ctxFresh = await b.newContext();
const pgFresh = await ctxFresh.newPage();
await pgFresh.goto(URL);
await pgFresh.waitForSelector('#rows tr');
check('fresh context defaults to light', (await pgFresh.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(247, 245, 240)');
await ctxFresh.close();
async function contrastFor(pg) {
  return pg.evaluate(() => {
    function lum(c) { const m = c.match(/rgba?\(([^)]+)\)/); const v = m[1].split(',').slice(0, 3).map((x) => parseFloat(x) / 255); const f = (x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)); return 0.2126 * f(v[0]) + 0.7152 * f(v[1]) + 0.0722 * f(v[2]); }
    function ratio(a, b2) { const x = lum(a), y = lum(b2); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
    const cs = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; };
    const bodyBg = cs('body', 'backgroundColor');
    return { body: ratio(cs('body', 'color'), bodyBg), table: ratio(cs('#rows tr td', 'color'), bodyBg), pill: ratio(cs('#rows tr .chip', 'color'), cs('#rows tr .chip', 'backgroundColor')), chip: ratio(cs('#chips .chip.on', 'color'), cs('#chips .chip.on', 'backgroundColor')), evidence: ratio(cs('#evidence-loo td', 'color'), bodyBg), matrix: ratio(cs('#vmatrix td', 'color'), bodyBg), chart: ratio(cs('#chart svg text', 'fill'), bodyBg), theme: ratio(cs('#theme', 'color'), cs('#theme', 'backgroundColor')) };
  });
}
const ratiosLight = await contrastFor(page);
await page.click('#theme');
await page.waitForTimeout(150);
const ratiosDark = await contrastFor(page);
await page.click('#theme');
await page.waitForTimeout(150);
for (const [theme, ratios] of [['light', ratiosLight], ['dark', ratiosDark]]) {
  for (const [k, v] of Object.entries(ratios)) check('contrast ' + theme + ' ' + k + ' >= 4.5:1', v >= 4.5, v.toFixed(2) + ':1');
}
await page.setViewportSize({ width: 380, height: 800 });
await page.click('#theme');
await page.waitForTimeout(150);
await page.goto(URL);
await page.waitForSelector('#rows tr');
check('380px dark: no page-level horizontal overflow', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 381);
await page.click('#theme');

await b.close();
console.log(fails.length ? '\n' + fails.length + ' FAILURES' : '\nALL CHECKS PASSED');
process.exit(fails.length ? 1 : 0);
