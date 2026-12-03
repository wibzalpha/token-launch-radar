// tools/share-boot.mjs — bootstrap IQR of the share for every candidate.
// 100 seeded refits of the stage-3 share model (seeds 2000..2099), same
// scheme as the audit (tools/v2b-share.mjs). Runs at build time in main.ts,
// which passes it to buildBoard as params.bootFn; the page reads the stored
// [q25, q75]. It lives here, not in dashboard/model.js, because the page
// never calls it and the dossier text budget (D21: 64,500) is tight.
// Dev only; main.ts imports it.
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

export function shareBoot(train, cands) {
  var acc = cands.map(function () { return []; });
  for (var b = 0; b < 100; b++) {
    var r = mulberry(2000 + b), sample = [];
    for (var i = 0; i < train.length; i++) sample.push(train[Math.floor(r() * train.length)]);
    var m = M.fitShare(sample, 3);
    for (var c = 0; c < cands.length; c++) acc[c].push(M.shareOf(m, cands[c]));
  }
  return acc.map(function (ps) {
    var s = ps.slice().sort(function (x, y) { return x - y; });
    return [M.quantile(s, 0.25), M.quantile(s, 0.75)];
  });
}
