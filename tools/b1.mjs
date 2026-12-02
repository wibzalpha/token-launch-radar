// B1 measurement (dev-only): how many board rows use the global fallback
// ('category-fallback', category has < 3 distinct tokened peers) and how many
// use thin-peers shrinkage ('thin-peers:N', 3-4 tokened peers, multiple shrunk
// toward the global median with w = n / (n + 5)). Reads the built data.js.
// Usage: node tools/b1.mjs [path-to-data.js]
import fs from 'node:fs';
const file = process.argv[2] || '/tmp/token-radar-check/out1/data.js';
const txt = fs.readFileSync(file, 'utf8');
const d = JSON.parse(txt.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const rows = d.rows;
const bench = d.benchmarks;
const has = (r, s) => String(r[15]).split(',').includes(s) || String(r[15]).includes(s);

const fb = rows.filter((r) => String(r[15]).includes('category-fallback'));
const thin = rows.filter((r) => String(r[15]).includes('thin-peers:'));
console.log('board rows:', rows.length);
console.log('global fallback (category-fallback):', fb.length, '(' + (100 * fb.length / rows.length).toFixed(1) + '%)');
console.log('thin-peers shrinkage (thin-peers:3/4):', thin.length, '(' + (100 * thin.length / rows.length).toFixed(1) + '%)');
console.log('neither (category median, n >= 5):', rows.length - fb.length - thin.length);
console.log();
console.log('Per-category (board rows, tokened peers n, category median, status):');
const cats = {};
for (const r of rows) {
  const c = r[2];
  if (!cats[c]) cats[c] = { rows: 0, fb: 0, thin: 0 };
  cats[c].rows++;
  if (String(r[15]).includes('category-fallback')) cats[c].fb++;
  if (String(r[15]).includes('thin-peers:')) cats[c].thin++;
}
const names = Object.keys(cats).sort((a, b) => cats[b].rows - cats[a].rows);
for (const c of names) {
  const b = bench[c];
  const n = b ? b[0] : 0;
  const med = b ? b[1] : null;
  const status = n < 3 ? 'GLOBAL FALLBACK' : (n < 5 ? 'thin-peers' : 'ok');
  console.log('  ' + c.padEnd(28) + ' rows=' + String(cats[c].rows).padStart(2) + ' n=' + String(n).padStart(2) + ' median=' + (med === null ? '  -   ' : med.toFixed(4)) + ' ' + status + (cats[c].fb ? ' fb=' + cats[c].fb : '') + (cats[c].thin ? ' thin=' + cats[c].thin : ''));
}
console.log();
console.log('Top 30 rows on fallback / thin-peers:');
let topFb = 0, topThin = 0;
for (let i = 0; i < 30; i++) {
  const r = rows[i];
  const isFb = String(r[15]).includes('category-fallback');
  const isThin = String(r[15]).includes('thin-peers:');
  if (isFb) topFb++;
  if (isThin) topThin++;
  console.log('  ' + String(i + 1).padStart(2) + ' ' + r[1].padEnd(22) + ' $' + Math.round(r[6] / 1e6) + 'M ' + r[9].padEnd(6) + ' ' + r[2] + ' n=' + (bench[r[2]] ? bench[r[2]][0] : 0) + (isFb ? ' FALLBACK' : '') + (isThin ? ' THIN' : ''));
}
console.log('Top 30: on global fallback ' + topFb + '/30 (' + (100 * topFb / 30).toFixed(0) + '%), on thin-peers ' + topThin + '/30');
console.log();
const conf = { high: 0, medium: 0, low: 0 };
for (const r of rows) conf[r[9]]++;
console.log('Confidence distribution: high=' + conf.high + ' medium=' + conf.medium + ' low=' + conf.low);
console.log('Global median:', d.globalMultiple, 'p25:', d.globalP25, 'p75:', d.globalP75, 'distinct tokens:', d.globalPeers);
