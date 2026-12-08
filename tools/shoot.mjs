// tools/shoot.mjs — takes the 3 dossier screenshots from a built /output dir.
// Framing (V2-D): every shot is clipped to end after a complete element, so no
// row, heading or nav is ever cut in half by the frame edge.
// 1-board.png: from the top (header, funnel, live proof, evidence ladders,
//   scenario controls + scenario line, verdict chips, board rows), clipped to
//   the bottom of the last board row that fits whole in 1440px (at least 8).
// 2-detail.png: detail of Veda, rank 3 (V9) — the screenshot row by convention;
//   the V2-B1 rule row is now sentora-curator, rank 2. Clipped 16px below the
//   whole plan, both drop-share rows and the sensitivity grid show (V5);
//   the prev/next nav is deliberately cropped.
// 3-filtered.png: verdict MARGINAL + category Risk Curators (12 rows, V9) at the
//   default scenario; scrolled so the scenario controls stay visible at the
//   top, clipped to the bottom of the last filtered row that fits whole
//   (at least 10), so no heading is sliced at the bottom edge. If the clip
//   would be under 800px, it extends to the next whole section below.
// Gate: 3-4 images, each <= 512 KiB, whole PNG/JPEG, long side <= 1440, short >= 800;
// target 300-350 KB each. Dev only. Usage: node tools/shoot.mjs <output-dir>
import { chromium } from 'playwright';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || '/tmp/token-radar-check/out1';
const shots = process.argv[3] || '/home/hatch/workspace/token-radar/screenshots';
const page_url = 'file://' + join(out, 'dashboard', 'index.html');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1440 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

// Bottom of the last table row that fits whole in the 1440px frame,
// measured in viewport coordinates; null when none fits.
async function lastWholeRowBottom() {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('#rows tr')];
    const whole = rows.filter((r) => { const b = r.getBoundingClientRect().bottom; return b > 0 && b <= 1440; });
    if (!whole.length) return null;
    return { count: whole.length, bottom: Math.ceil(whole[whole.length - 1].getBoundingClientRect().bottom) };
  });
}

await page.goto(page_url);
await page.waitForSelector('#rows tr');
await page.evaluate(() => window.scrollTo(0, 0));
const boardClip = await lastWholeRowBottom();
if (!boardClip || boardClip.count < 8) throw new Error('1-board: only ' + (boardClip ? boardClip.count : 0) + ' whole rows fit, need at least 8');
await page.screenshot({ path: join(shots, '1-board.png'), clip: { x: 0, y: 0, width: 1440, height: boardClip.bottom + 1 } });
console.log('1-board: ' + boardClip.count + ' whole rows, clip height ' + (boardClip.bottom + 1));

await page.goto(page_url + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
await page.evaluate(() => document.querySelector('#detail').scrollIntoView());
await page.waitForTimeout(200);
const detailClip = await page.evaluate(() => {
  // V5: clip below the sensitivity grid (the last block in the right column),
  // not below the net-economics list — the grid must show in 2-detail.
  const cols = [...document.querySelectorAll('#detail .detail-grid > div')];
  const bottom = Math.ceil(Math.max(...cols.map((c) => c.getBoundingClientRect().bottom))) + 16;
  return { bottom };
});
if (detailClip.bottom > 1440) throw new Error('2-detail: detail ends at ' + detailClip.bottom + 'px, past the 1440 frame');
await page.screenshot({ path: join(shots, '2-detail.png'), clip: { x: 0, y: 0, width: 1440, height: detailClip.bottom } });
console.log('2-detail: clip height ' + detailClip.bottom + ' (detail + grid + 16px margin, nav deliberately cropped)');

await page.setViewportSize({ width: 1440, height: 1440 });
await page.goto(page_url + '#filter=Risk_Curators~~~~~MARGINAL');
await page.waitForSelector('#rows tr');
// Scroll the filters to the top so the scenario controls stay visible and
// at least 10 filtered rows show in the frame, with a small offset so the
// controls card's top border stays visible.
await page.evaluate(() => { document.querySelector('.controls').scrollIntoView(); window.scrollBy(0, -12); });
await page.waitForTimeout(200);
const filteredClip = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#rows tr')];
  const whole = rows.filter((r) => { const b = r.getBoundingClientRect().bottom; return b > 0 && b <= 1440; });
  if (!whole.length) return null;
  const bottom = Math.ceil(whole[whole.length - 1].getBoundingClientRect().bottom);
  // Short side must be >= 800 (RULES baris 34). With only 12 filtered rows
  // (MARGINAL + Risk Curators) the board ends high, so extend the clip to
  // the bottom of the first whole section below the board that reaches 800,
  // walking down #summary, #calib, #basket, instead of cutting a card mid-way.
  const secs = ['#summary', '#calib', '#basket', '#f5note', '#nearfarm', '#best'].map((s) => { const e = document.querySelector(s); return e ? Math.ceil(e.getBoundingClientRect().bottom) : 0; });
  const reach = secs.filter((b) => b >= 800 && b <= 1440);
  return { count: whole.length, bottom: Math.max(bottom, reach.length ? Math.min(...reach) : Math.min(Math.max(...secs, bottom), 1440)) };
});
if (!filteredClip || filteredClip.count < 10) throw new Error('3-filtered: only ' + (filteredClip ? filteredClip.count : 0) + ' whole rows fit, need at least 10');
await page.screenshot({ path: join(shots, '3-filtered.png'), clip: { x: 0, y: 0, width: 1440, height: filteredClip.bottom + 1 } });
console.log('3-filtered: ' + filteredClip.count + ' whole rows, clip height ' + (filteredClip.bottom + 1));

for (const f of ['1-board.png', '2-detail.png', '3-filtered.png']) {
  const s = statSync(join(shots, f));
  console.log(f, s.size + ' bytes');
}
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
await browser.close();
