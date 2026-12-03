// tools/overlap.mjs — near-duplicate measurement for the farm plans (Phase 3, D6).
// V3 F4: measures the DISPLAYED plans — the 8 farm steps plus the render-time
// verify step (app.js prepends it; board.json is untouched, so the tool
// rebuilds the verify text with the same template + fmtPlanUsd).
// For every pair of rows in DIFFERENT families, the Jaccard similarity of the two
// plans' word sets; the maximum is reported and must stay below 0.6 (different
// families must not read alike). For neighbours in the SAME family (adjacent ranks),
// count how many of the 9 steps differ; neighbours must differ in >= 3 steps
// (not just a name swap). Dev only. Usage: node tools/overlap.mjs [data.js path]
import { readFileSync } from 'node:fs';
globalThis.window = {};
await import('../dashboard/model.js');
const { familyOf, fmtPlanUsd } = globalThis.RadarModel;

const dataJs = readFileSync(process.argv[2] || '/tmp/token-radar-check/out1/data.js', 'utf8');
const R = JSON.parse(dataJs.replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));

function verifyStep(a) {
  return 'Verify first: find \'' + a[0] + '\' on DefiLlama; confirm it shows ' + a[1] + ', TVL ' + fmtPlanUsd(a[3]) + ' S.';
}

function words(text) {
  return new Set(text.toLowerCase().replace(/[^a-z0-9$%.\s-]/g, ' ').split(/\s+/).filter(Boolean));
}
function jaccard(a, b) {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

const rows = R.rows.map((a) => ({
  slug: a[0], name: a[1], category: a[2], family: familyOf(a[2], R.tables), steps: [verifyStep(a)].concat(a[13])
}));
const byFam = {};
for (const r of rows) { (byFam[r.family] = byFam[r.family] || []).push(r); }
console.log('families: ' + Object.keys(byFam).sort().map((f) => f + ' ' + byFam[f].length).join(', '));

// Different-family pairs: max Jaccard.
let maxJ = 0, maxPair = null;
for (let i = 0; i < rows.length; i++) {
  for (let j = i + 1; j < rows.length; j++) {
    if (rows[i].family === rows[j].family) continue;
    const s = jaccard(words(rows[i].steps.join(' ')), words(rows[j].steps.join(' ')));
    if (s > maxJ) { maxJ = s; maxPair = [rows[i], rows[j]]; }
  }
}
console.log('different-family max Jaccard: ' + maxJ.toFixed(3) + '  (' + maxPair[0].slug + ' [' + maxPair[0].family + '] vs ' + maxPair[1].slug + ' [' + maxPair[1].family + '])');
console.log('different-family overlap ' + (maxJ < 0.6 ? 'PASS (< 0.6)' : 'FAIL (>= 0.6)'));

// Same-family neighbours (adjacent ranks): how many steps differ.
let worst = null;
for (const fam of Object.keys(byFam).sort()) {
  const list = byFam[fam];
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1];
    let diff = 0;
    for (let k = 0; k < 9; k++) if (a.steps[k] !== b.steps[k]) diff++;
    if (!worst || diff < worst.diff) worst = { fam, a, b, diff };
  }
}
console.log('same-family neighbours: worst case ' + worst.diff + '/9 steps differ  (' + worst.a.slug + ' vs ' + worst.b.slug + ' [' + worst.fam + '])');
console.log('same-family neighbour diff ' + (worst.diff >= 3 ? 'PASS (>= 3)' : 'FAIL (< 3)'));

// Show the full diff of one same-family neighbour pair (the worst one).
console.log('\n--- worst same-family neighbour diff: ' + worst.a.slug + ' vs ' + worst.b.slug + ' ---');
for (let k = 0; k < 9; k++) {
  console.log('step ' + (k + 1) + (worst.a.steps[k] === worst.b.steps[k] ? ' SAME  ' : ' DIFF  ') + worst.a.steps[k]);
  if (worst.a.steps[k] !== worst.b.steps[k]) console.log('         vs   ' + worst.b.steps[k]);
}
process.exit(maxJ < 0.6 && worst.diff >= 3 ? 0 : 1);
