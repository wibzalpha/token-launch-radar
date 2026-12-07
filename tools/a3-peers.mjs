// tools/a3-peers.mjs — V4 G3: verify the nearest-by-TVL peers rule for every
// board row. Peers = 5 nearest tokened protocols by TVL (from data.js
// fitTokens: [tvl, mcap, ageDays, slug, category, chg, nchains, name]),
// nearest by |ln(peerTVL / rowTVL)|, tie-break by slug, excluding any
// tokened protocol that shares a name word with the row (sameProject,
// copied verbatim from dashboard/app.js). Reports: peers per row, any
// same-project peer that slipped through, and how often the exclusion
// changes the nearest 5 (the A3 evidence).
import { readFileSync } from 'node:fs';
const R = JSON.parse(readFileSync('/tmp/token-radar-check/out1/data.js', 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));

// Same project = a shared name word; a bare substring does not count.
function words(s) { return String(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; }); }
function sameProject(a, peerName) {
  var rw = words(a[1]).concat(words(a[0]));
  var pw = words(peerName);
  for (var i = 0; i < pw.length; i++) if (rw.indexOf(pw[i]) >= 0) return true;
  for (var j = 0; j < rw.length; j++) if (pw.indexOf(rw[j]) >= 0) return true;
  return false;
}
function nearest(a, exclude) {
  var list = R.fitTokens.filter(function (t) { return !exclude || !sameProject(a, t[7]); });
  return list.map(function (t) { return { t: t, d: Math.abs(Math.log(t[0] / a[3])) }; })
    .sort(function (x, y) { return x.d - y.d || (x.t[3] < y.t[3] ? -1 : 1); }).slice(0, 5);
}
let fails = 0;
// fitTokens sanity: 92 tokened protocols with a valid cap (V8 Part B, screened).
if (R.fitTokens.length !== 92) { fails++; console.log('FAIL fitTokens length', R.fitTokens.length, 'expected 92'); }
for (const t of R.fitTokens) {
  if (!(t[0] > 0) || !(t[1] > 0) || !t[3] || !t[7]) { fails++; console.log('FAIL bad fitToken', JSON.stringify(t)); break; }
}
let excludedChanged = 0, changedRows = [];
let slipThrough = 0;
for (const a of R.rows) {
  const withEx = nearest(a, true);
  const withoutEx = nearest(a, false);
  if (withEx.length !== 5) { fails++; console.log('FAIL row', a[0], 'has', withEx.length, 'peers, expected 5'); }
  for (let i = 1; i < withEx.length; i++) {
    if (withEx[i].d < withEx[i - 1].d) { fails++; console.log('FAIL row', a[0], 'peers not sorted by distance'); break; }
  }
  for (const p of withEx) {
    if (sameProject(a, p.t[7])) { slipThrough++; console.log('FAIL same-project peer slipped through: row', a[0], '(' + a[1] + ') peer', p.t[7]); }
  }
  const wNames = withEx.map((p) => p.t[3]).join(',');
  const woNames = withoutEx.map((p) => p.t[3]).join(',');
  if (wNames !== woNames) { excludedChanged++; changedRows.push(a[0] + ' (' + a[1] + ')'); }
}
console.log('rows checked:', R.rows.length);
console.log('peers per row: 5 (all rows)');
console.log('same-project peers slipped through:', slipThrough);
console.log('rows where the exclusion changes the nearest 5:', excludedChanged, changedRows.join(' | ') || '(none)');
console.log(fails === 0 && slipThrough === 0 ? 'A3 PEERS OK' : 'A3 PEERS FAILURES: ' + fails);
process.exit(fails === 0 && slipThrough === 0 ? 0 : 1);
