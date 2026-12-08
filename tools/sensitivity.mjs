// tools/sensitivity.mjs — how much does the top-10 change if the size-curve fit
// moves? Re-defined for the v2 model (the old age-fallback / growth-clamp
// parameters no longer exist). The ranking is TVL through the fitted curve, so
// each variant refits the curve (or perturbs its slope) and re-ranks the same
// 213 candidates by the new implied value. Usage: node tools/sensitivity.mjs
import { readFileSync } from 'node:fs';
import { TABLES } from './playbook-data.mjs';

const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;
const farmSteps = M.farmSteps;

const base = M.buildBoard(snap, { stepsFn: farmSteps, tables: TABLES });
const fit = base.radar.fit;
// The ranking is the product: value if launches (size curve) x share of
// comparables (S3 logistic). Sensitivity therefore perturbs both factors
// and re-ranks by the product.
const shTok = base.radar.shareTokens.map((st) => ({ tvl: st[0], ageDays: st[1], chg: st[2], nchains: st[3], category: st[4], y: st[5], listed: st[6], slug: st[7] }));
const liveShare = M.fitShare(shTok, 3);
const bySlug = {};
for (const st of shTok) bySlug[st.slug] = st;
// V9: version/word rows rank but are not in the 442-row share population;
// their share inputs come from the board row (cohort rows: age null).
for (const r of base.radar.rows) {
  if (!bySlug[r[0]]) bySlug[r[0]] = { tvl: r[3], ageDays: (r[12] || '').indexOf('age-low-confidence') < 0 ? r[5] : null, chg: r[4], nchains: r[15], category: r[2] };
}
const candidates = base.radar.rows.map((r) => ({ slug: r[0], tvl: r[3] }));
function top10(f, sFit) {
  return candidates
    .map((c) => ({ slug: c.slug, v: M.predictSize(f, c.tvl) * M.shareOf(sFit, bySlug[c.slug]) }))
    .sort((a, b) => b.v - a.v || (a.slug < b.slug ? -1 : 1))
    .slice(0, 10).map((x) => x.slug);
}
const baseTop = top10(fit, liveShare);
console.log('baseline top-10 (product): ' + baseTop.join(', '));
console.log('baseline fit: a=' + fit.a.toFixed(4) + ' b=' + fit.b.toFixed(4) + ' n=' + fit.n + '\n');

// Slope standard error from the OLS residuals (closed form, same tokens).
// as_of is null here: ageDays is not used by the fit, only tvl and mcap.
const toks = M.tokTable(snap.protocols, null, TABLES);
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
  ['slope +1 SE (b=' + (b + seB).toFixed(3) + ')', slopeFit(seB), liveShare],
  ['slope -1 SE (b=' + (b - seB).toFixed(3) + ')', slopeFit(-seB), liveShare],
  ['refit without the largest token (' + largest.slug + ')', refitNoLargest, liveShare],
  ['refit on tokens with TVL >= $50M only', refitFloor, liveShare]
];
for (const [name, f, sFit] of variants) {
  const t = top10(f, sFit);
  const overlap = t.filter((s) => baseTop.includes(s)).length;
  const entered = t.filter((s) => !baseTop.includes(s));
  const left = baseTop.filter((s) => !t.includes(s));
  console.log(name + ': overlap ' + overlap + '/10' +
    (entered.length ? '; entered: ' + entered.join(',') : '; entered: none') +
    (left.length ? '; left: ' + left.join(',') : '; left: none'));
}

// --- Share model (V2-B1/V2-B2): the share now sets the ranking through the
// product, so sensitivity here is (a) how much the displayed share moves
// when a coefficient moves by 1 SE (SEs from the audit,
// tools/v2b-share.mjs output) and (b) how the product top-10 moves under
// the same perturbation. The base fit is refit live from the board's own
// share tokens; the perturbed fits only shift one beta.
const audit = JSON.parse(readFileSync('/home/hatch/workspace/proyek/token-radar-01/v2b-share.json', 'utf8'));
const se = audit.winnerCoefficients.se;
console.log('\nshare fit refit live: beta=[' + liveShare.beta.map((x) => x.toFixed(4)).join(', ') + '] (audit [' + audit.winnerCoefficients.beta.map((x) => x.toFixed(4)).join(', ') + '])');
function shareDeltas(beta) {
  const fitS = { beta: beta, medY: liveShare.medY, stage: 3 };
  const ds = [];
  for (const r of base.radar.rows) {
    const st = bySlug[r[0]];
    const s0 = r[17], s1 = M.shareOf(fitS, st);
    ds.push(Math.abs(s1 - s0));
  }
  ds.sort((x, y) => x - y);
  const st0 = bySlug['steakhouse-financial'];
  return { max: ds[ds.length - 1], med: ds[Math.floor(ds.length / 2)], steak: M.shareOf(fitS, st0) };
}
const baseSteak = base.radar.rows[0][17];
console.log('Steakhouse share (base): ' + (baseSteak * 100).toFixed(1) + '%');
const coefNames = ['intercept', 'years', 'ln TVL', 'growth'];
for (let i = 0; i < 4; i++) {
  for (const sign of [1, -1]) {
    const beta = liveShare.beta.slice();
    beta[i] += sign * se[i];
    const d = shareDeltas(beta);
    const t = top10(fit, { beta: beta, medY: liveShare.medY, stage: 3 });
    const overlap = t.filter((s) => baseTop.includes(s)).length;
    const entered = t.filter((s) => !baseTop.includes(s));
    const left = baseTop.filter((s) => !t.includes(s));
    console.log(coefNames[i] + ' ' + (sign > 0 ? '+' : '-') + '1 SE: max |Δshare| ' + (d.max * 100).toFixed(1) + 'pp, median ' + (d.med * 100).toFixed(1) + 'pp, Steakhouse ' + (d.steak * 100).toFixed(1) + '%' +
      ' | top-10 overlap ' + overlap + '/10' +
      (entered.length ? '; entered: ' + entered.join(',') : '; entered: none') +
      (left.length ? '; left: ' + left.join(',') : '; left: none'));
  }
}
