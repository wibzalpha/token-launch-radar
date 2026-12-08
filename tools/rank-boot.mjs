// tools/rank-boot.mjs — seeded bootstrap rank ranges (F8, V8 Part F).
//
// 200 refits (mulberry32 seeds 3000..3199): resample the 92 fit tokens,
// refit the size curve; resample the 442 share rows, refit S3; rank all
// 213 candidates by implied value each refit. Returns [q05, q95] of rank
// per candidate (rounded to whole ranks). Runs at build time in main.ts;
// the page reads the stored ranges. Same resampling scheme as the audit
// (tools/v2b-share.mjs) and share-boot.mjs.
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;

function mulberry(seed) {
  var a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rankBoot(fitToks, shareRows, cands) {
  var acc = cands.map(function () { return []; });
  for (var b = 0; b < 200; b++) {
    var r = mulberry(3000 + b), ts = [], ss = [];
    for (var i = 0; i < fitToks.length; i++) ts.push(fitToks[Math.floor(r() * fitToks.length)]);
    for (var j = 0; j < shareRows.length; j++) ss.push(shareRows[Math.floor(r() * shareRows.length)]);
    var fit = M.fitSizeCurve(ts), sh = M.fitShare(ss, 3);
    var imp = cands.map(function (c, k) { return [k, M.predictSize(fit, c.tvl) * M.shareOf(sh, c)]; });
    imp.sort(function (x, y) { return y[1] - x[1] || (cands[y[0]].tvl - cands[x[0]].tvl) || (x[0] - y[0]); });
    for (var k = 0; k < imp.length; k++) acc[imp[k][0]].push(k + 1);
  }
  return acc.map(function (rs) {
    var s = rs.slice().sort(function (x, y) { return x - y; });
    return [Math.round(M.quantile(s, 0.05)), Math.round(M.quantile(s, 0.95))];
  });
}
