// tools/sensitivity.mjs — how much does the top-10 change if the size-curve fit
// moves? Re-defined for the v2 model (the old age-fallback / growth-clamp
// parameters no longer exist). The ranking is TVL through the fitted curve, so
// each variant refits the curve (or perturbs its slope) and re-ranks the same
// 178 candidates by the new implied value. Usage: node tools/sensitivity.mjs
import { readFileSync } from 'node:fs';

const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;

const base = M.buildBoard(snap);
const fit = base.radar.fit;
const candidates = base.radar.rows.map((r) => ({ slug: r[0], tvl: r[3] }));
function top10(f) {
  return candidates
    .map((c) => ({ slug: c.slug, v: M.predictSize(f, c.tvl) }))
    .sort((a, b) => b.v - a.v || (a.slug < b.slug ? -1 : 1))
    .slice(0, 10).map((x) => x.slug);
}
const baseTop = top10(fit);
console.log('baseline top-10: ' + baseTop.join(', '));
console.log('baseline fit: a=' + fit.a.toFixed(4) + ' b=' + fit.b.toFixed(4) + ' n=' + fit.n + '\n');

// Slope standard error from the OLS residuals (closed form, same tokens).
// as_of is null here: ageDays is not used by the fit, only tvl and mcap.
const toks = M.buildTokenTable(snap.protocols, null);
const n = toks.length;
let sx = 0, sy = 0, sxx = 0, sxy = 0;
for (const t of toks) { const x = Math.log(t.tvl / 1e8), y = Math.log(t.mcap); sx += x; sy += y; sxx += x * x; sxy += x * y; }
const mx = sx / n, my = sy / n;
const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
const a = (sy - b * sx) / n;
let rss = 0;
for (const t of toks) { const r = Math.log(t.mcap) - (a + b * Math.log(t.tvl / 1e8)); rss += r * r; }
const s2 = rss / (n - 2);
const seB = Math.sqrt(s2 / (sxx - n * mx * mx));
console.log('slope SE: ' + seB.toFixed(4) + ' (b=' + b.toFixed(4) + ', a=' + a.toFixed(4) + ')\n');
// Slope variants keep the line through the centroid (a = my - b*mx).
function slopeFit(db) { const bb = b + db; return { a: my - bb * mx, b: bb, n }; }
const largest = toks.reduce((m, t) => (t.tvl > m.tvl ? t : m), toks[0]);
const refitNoLargest = M.fitSizeCurve(toks.filter((t) => t !== largest));
const refitFloor = M.fitSizeCurve(toks.filter((t) => t.tvl >= 5e7));
const variants = [
  ['slope +1 SE (b=' + (b + seB).toFixed(3) + ')', slopeFit(seB)],
  ['slope -1 SE (b=' + (b - seB).toFixed(3) + ')', slopeFit(-seB)],
  ['refit without the largest token (' + largest.slug + ')', refitNoLargest],
  ['refit on tokens with TVL >= $50M only', refitFloor]
];
for (const [name, f] of variants) {
  const t = top10(f);
  const overlap = t.filter((s) => baseTop.includes(s)).length;
  const entered = t.filter((s) => !baseTop.includes(s));
  const left = baseTop.filter((s) => !t.includes(s));
  console.log(name + ': overlap ' + overlap + '/10' +
    (entered.length ? '; entered: ' + entered.join(',') : '; entered: none') +
    (left.length ? '; left: ' + left.join(',') : '; left: none'));
}
