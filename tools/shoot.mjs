// tools/shoot.mjs — takes the 3 dossier screenshots from a built /output dir.
// 1-board.png: first screen (header, funnel, live proof, evidence ladders,
//   scenario controls, verdict columns, board rows), 1440x1440 from the top
//   so the ladders and at least 8 ranked rows show (rows are 42px; the 10th
//   row ends at y=1401).
// 2-detail.png: detail of Veda, rank 2 — the highest-ranked row with data
//   check "complete" in the top 15 and no disclosure (V2-B1 rule: a detail
//   screenshot must not feature a row whose disclosure says its token already
//   trades). Captured at 1440x1440 with the detail scrolled to the top: the
//   plan table ends at 1009px and the net-economics list at 1428px inside the
//   1491px detail, so the whole farm plan is visible (only the prev/next nav
//   at the very bottom is cut). Long side 1440, short side 1440 — inside the
//   gate (long <= 1440, short >= 800).
// 3-filtered.png: verdict MARGINAL + category Risk Curators (25 rows) at the
//   default scenario, 1440x1440; scrolled so the scenario controls stay
//   visible at the top and at least 10 filtered rows show. (FARM is 0 rows
//   at the defaults, so a FARM story cannot be shot.)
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

await page.goto(page_url);
await page.waitForSelector('#rows tr');
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: join(shots, '1-board.png') });

await page.goto(page_url + '#detail=veda');
await page.waitForFunction(() => !document.querySelector('#detail').hidden);
await page.evaluate(() => document.querySelector('#detail').scrollIntoView());
await page.waitForTimeout(200);
await page.screenshot({ path: join(shots, '2-detail.png') });

await page.setViewportSize({ width: 1440, height: 1440 });
await page.goto(page_url + '#filter=Risk_Curators~~~~~MARGINAL');
await page.waitForSelector('#rows tr');
// Scroll the filters to the top so the scenario controls stay visible and
// at least 10 filtered rows show in the frame, with a small offset so the
// controls card's top border stays visible.
await page.evaluate(() => { document.querySelector('.controls').scrollIntoView(); window.scrollBy(0, -12); });
await page.waitForTimeout(200);
await page.screenshot({ path: join(shots, '3-filtered.png') });

for (const f of ['1-board.png', '2-detail.png', '3-filtered.png']) {
  const s = statSync(join(shots, f));
  console.log(f, s.size + ' bytes');
}
console.log('page errors:', errors.length ? errors.join(' | ') : 'none');
await browser.close();
