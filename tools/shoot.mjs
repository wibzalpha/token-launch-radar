// tools/shoot.mjs — takes the 3 dossier screenshots from a built /output dir:
// 1-board.png (the board), 2-detail.png (a protocol's detail view),
// 3-filtered.png (the board filtered by category). Dev only.
// Usage: node tools/shoot.mjs <output-dir>  (defaults to /tmp/token-radar-check/out1)
import { chromium } from 'playwright';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || '/tmp/token-radar-check/out1';
const shots = join(process.cwd(), 'screenshots');
const page_url = 'file://' + join(out, 'dashboard', 'index.html');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

async function shoot(url, name) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#rows tr').length > 0, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const path = join(shots, name);
  await page.screenshot({ path });
  const bytes = statSync(path).size;
  console.log(name + ': ' + bytes + ' bytes' + (bytes > 524288 ? '  OVER 512 KiB CAP' : ''));
  if (bytes > 524288) process.exitCode = 1;
}

await shoot(page_url + '?v=1', '1-board.png');
await shoot(page_url + '?v=2#detail=steakhouse-financial', '2-detail.png');
await shoot(page_url + '?v=3#filter=' + encodeURIComponent('Risk Curators'), '3-filtered.png');
await browser.close();
console.log('done');
