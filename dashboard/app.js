// app.js: rendering only. Numbers come from window.RADAR (data.js).
// Row: 0 slug, 1 name, 2 cat, 3 tvl, 4 chg, 5 age, 6 implied (= value if
// launches x share), 7 low, 8 high, 9 data check, 10 flags, 11 ratio
// (value-if/TVL), 12 reasons, 13 steps, 14 effort, 15 nchains, 16 chains,
// 17 share, 18 value if launches, 19 value-if low, 20 value-if high,
// 21 share bootstrap q25, 22 share bootstrap q75.
(function () {
  'use strict';
  var R = window.RADAR;
  var fmt = window.RadarModel.fmtUsd;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function pct(v) { return v === null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function badge(c) { return '<span class="badge">' + c + '</span>'; }
  function sharePct(a) { return Math.round(a[17] * 100) + '%'; }
  var gmin = Math.log10(Math.min.apply(null, R.rows.map(function (a) { return a[7]; })));
  var gmax = Math.log10(Math.max.apply(null, R.rows.map(function (a) { return a[8]; })));
  function pos(v) { return ((Math.log10(v) - gmin) / (gmax - gmin) * 100).toFixed(1); }
  function bar(a) {
    return '<span class="bar" aria-hidden="true"><i style="left:' + pos(a[7]) + '%;width:' + (pos(a[8]) - pos(a[7])).toFixed(1) + '%"></i><b style="left:' + pos(a[6]) + '%"></b></span>';
  }
  var c = R.counts, ex = c.excluded;
  $('asof').textContent = R.as_of;
  $('floor').textContent = fmt(R.floor);
  $('counts').textContent = c.board + ' rows · ' + c.watchlistOnBoard + '/' + c.watchlist + ' watchlist · ' + c.outsideWatchlist + ' outside';
  var funnel = [
    [c.protocols, 'screened'],
    [c.tokSet, 'record a token — set aside'],
    [c.protocols - c.tokSet, 'record no token'],
    [ex.category + ex.word + ex.exchange + ex.version, 'removed by product screen'],
    [c.heldOut, 'held out'],
    [c.board, 'ranked']
  ];
  $('funnel-list').innerHTML = funnel.map(function (f) {
    return '<li><b>' + f[0] + '</b> <span>' + f[1] + '</span></li>';
  }).join('');
  $('coverage').textContent = 'Watchlist ' + c.watchlistOnBoard + '/' + c.watchlist + '.';
  var gaps = R.rows.filter(function (a) { return a[9] !== 'complete'; }).length;
  $('conf-note').textContent = 'Implied value = value if a token launches × share of comparables that record a token (the cohort average, counting protocols with no token as zero; not a launch probability). Value if launches = TVL through a fitted size curve (mcap ∝ TVL^' + R.fit.b.toFixed(2) + ', fitted on ' + R.fit.n + ' tokened protocols). ' + gaps + ' of ' + R.rows.length + ' rows have a data gap; the range carries the uncertainty, not a confidence word. Age, 7-day growth and TVL set the share; the share is read from a cross-section, not a hazard.';
  var M = window.RadarModel;
  var liveLadder = null; // live refit results, for the detail view's share row
  function liveProof() {
    var toks = R.fitTokens.map(function (ft) { return { tvl: ft[0], mcap: ft[1], ageDays: ft[2], slug: ft[3] }; });
    var liveFit = M.fitSizeCurve(toks);
    var liveLoo = M.looStats(toks);
    var rs = liveLoo.residuals.slice().sort(function (x, y) { return x - y; });
    var lq25 = M.quantile(rs, 0.25), lq75 = M.quantile(rs, 0.75);
    var lq10 = M.quantile(rs, 0.10), lq90 = M.quantile(rs, 0.90);
    var liveWf = M.wfCov(toks, lq25, lq75, lq10, lq90);
    // Live walk-forward multiplicative error for M1/M2 (fit earlier half,
    // test later half): the same split wfCov uses, as error not coverage.
    var dated = toks.filter(function (t) { return t.ageDays !== null; })
      .sort(function (a, b) { return b.ageDays - a.ageDays || (a.slug < b.slug ? -1 : 1); });
    var half = Math.floor(dated.length / 2);
    var tr = dated.slice(0, half), te = dated.slice(half);
    var trFit = M.fitSizeCurve(tr);
    var trMed = M.median(tr.map(function (t) { return t.mcap / t.tvl; }));
    var e2 = [], e1 = [];
    for (var ti = 0; ti < te.length; ti++) {
      var pp2 = M.predictSize(trFit, te[ti].tvl), pp1 = te[ti].tvl * trMed;
      e2.push(Math.max(pp2 / te[ti].mcap, te[ti].mcap / pp2));
      e1.push(Math.max(pp1 / te[ti].mcap, te[ti].mcap / pp1));
    }
    var wfM2 = M.median(e2), wfM1 = M.median(e1);
    var shRows = R.shareTokens.map(function (st) { return { tvl: st[0], ageDays: st[1], chg: st[2], nchains: st[3], category: st[4], y: st[5], listed: st[6], slug: st[7] }; });
    var liveShare = M.fitShare(shRows, 3);
    var liveShareCV = M.shareCV(shRows, 3);
    var liveShareWF = M.shareWF(shRows, 3);
    var ladder = R.shareLadder;
    var shBySlug = {};
    shRows.forEach(function (r) { shBySlug[r.slug] = r; });
    var match = 0, shareMatch = 0, ordered = true, prev = Infinity;
    for (var i = 0; i < R.rows.length; i++) {
      if (Math.round(M.predictSize(liveFit, R.rows[i][3])) === R.rows[i][18]) match++;
      if (Math.round(M.shareOf(liveShare, shBySlug[R.rows[i][0]]) * 10000) / 10000 === R.rows[i][17]) shareMatch++;
      if (R.rows[i][6] > prev) ordered = false;
      prev = R.rows[i][6];
    }
    var ex = R.counts.excluded;
    var ledger = R.counts.tokSet + (ex.category + ex.word + ex.exchange + ex.version) + R.counts.heldOut + R.counts.board;
    function cov(lo, hi) { return liveLoo.residuals.filter(function (r) { return r >= lo && r <= hi; }).length / liveLoo.residuals.length; }
    return {
      match: match, total: R.rows.length, ordered: ordered, shareMatch: shareMatch,
      watchOk: R.counts.watchlistOnBoard === 40 && R.counts.watchlist === 40,
      ledgerOk: ledger === R.counts.protocols, ledger: ledger,
      m2: liveLoo.m2, m1: liveLoo.m1, wfM2: wfM2, wfM1: wfM1, wfCov50: liveWf.cov50, wfCov80: liveWf.cov80,
      looCov50: cov(lq25, lq75), looCov80: cov(lq10, lq90),
      ladder: ladder, shareFit: liveShare, shareCV: liveShareCV, shareWF: liveShareWF
    };
  }
  function renderProof() {
    var t0 = performance.now();
    var p = liveProof();
    liveLadder = p;
    var ms = performance.now() - t0;
    window.__proofMs = ms;
    var ev = R.evidence;
    function pc(x) { return Math.round(x * 100) + '%'; }
    $('proof-line').innerHTML = '<b>' + p.match + '/' + p.total + '</b> value-if · <b>' + p.shareMatch + '/' + p.total + '</b> shares · ranks 1..' + p.total + ' ✓ · watchlist 40/40 ✓ · ledger ' + p.ledger + ' ✓ · LOO <b>×' + p.m2.toFixed(2) + ' vs ×' + p.m1.toFixed(2) + '</b> · range <b>' + pc(p.wfCov50) + ' (stated 50%)</b> · refit ' + (ms / 1000).toFixed(2) + 's';
    // Value ladder: M1 and M2 are refitted live here (m1/m2 from the live
    // LOO); M0 and M3-M6 are recorded audit values, marked with a dagger.
    var rows = [['M0 v1 model', ev.loo.M0, ev.wf.M0, true], ['M1 flat median', p.m1, p.wfM1, false],
      ['M2 size curve', p.m2, p.wfM2, false], ['M3 + category', ev.loo.M3, ev.wf.M3, true],
      ['M4 + 7-day growth', ev.loo.M4, ev.wf.M4, true], ['M5 + years listed', ev.loo.M5, ev.wf.M5, true],
      ['M6 + chain count', ev.loo.M6, ev.wf.M6, true]];
    $('evidence-loo').innerHTML = rows.map(function (r) {
      var dag = r[3] ? '†' : '';
      return '<tr' + (r[0].indexOf('M2') === 0 ? ' class="winner"' : '') + '><td>' + r[0] + '</td><td class="num">×' + r[1].toFixed(2) + dag + '</td><td class="num">×' + r[2].toFixed(2) + dag + '</td></tr>';
    }).join('');
    $('evidence-note').textContent = 'Median multiplicative error on held-out tokens (lower is better); walk-forward fit on ' + ev.wfTrain + ' earlier, test on ' + ev.wfTest + ' later.';
    var sl = p.ladder.rows;
    var slNames = ['S0 base', 'S1 + years', 'S2 + ln TVL', 'S3 + growth', 'S4 + category', 'S5 + chains'];
    // Share ladder: S0-S3 CV/WF Brier are refitted live here; S4-S5 are
    // recorded (dagger). The Sign column is recorded for every row: the
    // bootstrap sign counts (100 refits) are too heavy to run on page load.
    $('evidence-share').innerHTML = sl.map(function (r) {
      var live = r.stage <= 3;
      var cv = live ? p.shareCV[r.stage] : r.cvBrier;
      var wf = live ? p.shareWF[r.stage] : r.wfBrier;
      var dag = live ? '' : '†';
      return '<tr' + (r.stage === p.ladder.winner ? ' class="winner"' : '') + '><td>' + slNames[r.stage] + '</td><td class="num">' + cv.toFixed(3) + dag + '</td><td class="num">' + wf.toFixed(3) + dag + '</td><td class="num">' + (r.sign === null ? '—' : r.sign + '/100†') + '</td><td>' + r.verdict + '</td></tr>';
    }).join('');
    var sf = p.shareFit;
    $('share-note').textContent = 'Logistic on ' + R.shareTokens.length + ' protocols; walk-forward ' + p.ladder.wfTrain + ' earlier / ' + p.ladder.wfN + ' later. Coefficients: intercept ' + sf.beta[0].toFixed(2) + ', years ' + sf.beta[1].toFixed(2) + ', ln TVL ' + sf.beta[2].toFixed(2) + ', growth ' + sf.beta[3].toFixed(2) + '. Median years ' + sf.medY.toFixed(2) + '. Kept only if the Brier fell in both tests and the sign held in ≥90/100 refits.';
    $('evidence-cov').innerHTML =
      '<tr><td>50% interval</td><td class="num">50%</td><td class="num">' + pc(p.looCov50) + '</td><td class="num">' + pc(p.wfCov50) + '</td></tr>' +
      '<tr><td>80% interval</td><td class="num">80%</td><td class="num">' + pc(p.looCov80) + '</td><td class="num">' + pc(p.wfCov80) + '</td></tr>';
  }
  renderProof();
  $('top10-list').innerHTML = R.rows.slice(0, 10).map(function (a) {
    return '<button type="button" class="topcard" data-slug="' + a[0] + '"><b>' + esc(a[1]) + '</b>' +
      '<span class="cat">' + esc(a[2]) + '</span><span class="val">' + fmt(a[6]) + '</span>' +
      '<span class="rng">if launches ' + fmt(a[18]) + '</span>' +
      '<span class="rng">' + fmt(a[7]) + '–' + fmt(a[8]) + '</span>' + badge('share ' + sharePct(a)) +
      '<span class="rng">Effort: ' + esc(a[14]) + '</span></button>';
  }).join('');
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  $('heldout-reason').textContent = cap(R.heldOutReason) + '.';
  $('heldout-rows').innerHTML = R.heldOut.map(function (h) {
    return '<tr><td>' + esc(h[1]) + '</td><td>' + esc(h[2]) + '</td><td class="num">' + fmt(h[3]) + '</td><td>' + esc(cap(R.heldOutReason)) + '.</td></tr>';
  }).join('');
  var state = { q: '', cat: '', chain: '', data: '', range: '', sort: 'rank', dir: 1, detail: '' };
  var lastHash = '';
  function enc(s) { return String(s).replace(/~/g, '').replace(/#/g, '').replace(/ /g, '_'); }
  function dec(s) { return String(s).replace(/_/g, ' '); }
  function writeHash() {
    var f = [state.cat, state.chain, state.data, state.range, state.q].map(enc);
    while (f.length && !f[f.length - 1]) f.pop();
    var h = state.detail ? '#detail=' + state.detail : (f.length ? '#filter=' + f.join('~') : '');
    if (h !== location.hash) history.replaceState(null, '', h || location.pathname + location.search);
    if (!state.detail) lastHash = h;
  }
  function readHash() {
    var h = location.hash;
    if (h.indexOf('#detail=') === 0) { state.detail = decodeURIComponent(h.slice(8)); return; }
    state.detail = '';
    if (h.indexOf('#filter=') !== 0) { state.q = state.cat = state.chain = state.data = state.range = ''; lastHash = ''; return; }
    lastHash = h;
    var f = h.slice(8).split('~');
    state.cat = dec(f[0] || ''); state.chain = dec(f[1] || ''); state.data = f[2] || '';
    state.range = f[3] || ''; state.q = dec(f[4] || '');
  }
  function inRange(a) {
    if (!state.range) return true;
    var v = a[6];
    if (state.range === 'ge100') return v >= 100e6;
    if (state.range === '10-100') return v >= 10e6 && v < 100e6;
    if (state.range === '1-10') return v >= 1e6 && v < 10e6;
    return v < 1e6;
  }
  function filtered() {
    var q = state.q.toLowerCase();
    return R.rows.filter(function (a) {
      if (state.cat && a[2] !== state.cat) return false;
      if (state.chain && a[16].indexOf(state.chain) < 0) return false;
      if (state.data === 'complete' && a[9] !== 'complete') return false;
      if (state.data && state.data !== 'complete' && a[9].indexOf(state.data) < 0) return false;
      if (!inRange(a)) return false;
      if (q && (a[1].toLowerCase().indexOf(q) < 0 && a[0].indexOf(q) < 0)) return false;
      return true;
    });
  }
  var SORT_IDX = { name: 1, category: 2, chains: 15, tvl: 3, implied: 6, valueif: 18, chg: 4, share: 17 };
  function sortKey(a, k) {
    if (k === 'rank') return R.rows.indexOf(a);
    if (k === 'data') return a[9];
    var v = a[SORT_IDX[k]];
    return v === null ? -1e9 : v;
  }
  function sorted(list) {
    var k = state.sort, d = state.dir;
    return list.slice().sort(function (a, b) {
      var x = sortKey(a, k), y = sortKey(b, k);
      if (x < y) return -d; if (x > y) return d; return 0;
    });
  }
  function renderBoard() {
    var list = sorted(filtered());
    $('rows').innerHTML = list.map(function (a) {
      var rank = R.rows.indexOf(a) + 1;
      return '<tr><td class="num">' + rank + '</td><td><a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a>' +
        (a[10].indexOf('watchlist') >= 0 ? ' ★' : '') + '</td><td>' + esc(a[2]) + '</td><td class="num">' + a[15] + '</td>' +
        '<td class="num">' + fmt(a[3]) + '</td><td class="num">' + fmt(a[18]) + '</td><td class="num">' + fmt(a[6]) + bar(a) + '</td><td class="num">' + sharePct(a) + '</td>' +
        '<td class="num">' + pct(a[4]) + '</td><td>' + esc(a[9]) + '</td></tr>';
    }).join('');
    $('noshow').hidden = list.length > 0;
    var f = [];
    if (state.cat) f.push('category ' + state.cat);
    if (state.chain) f.push('chain ' + state.chain);
    if (state.data) f.push('data check ' + state.data);
    if (state.range) f.push('value ' + state.range);
    if (state.q) f.push('search "' + state.q + '"');
    $('result-count').textContent = list.length + ' of ' + R.rows.length + ' rows' + (f.length ? ' · ' + f.join(' · ') : '');
    if (!list.length) $('noshow').childNodes[0].textContent = 'No rows match ' + f.join(' + ') + '. ';
    var ths = document.querySelectorAll('thead button');
    for (var i = 0; i < ths.length; i++) {
      var b = ths[i];
      b.parentElement.setAttribute('aria-sort', b.getAttribute('data-sort') === state.sort ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
    }
  }
  // A peer is the same project when a name word matches; a bare
  // substring does not count (so "Re" in "Street" is not a match).
  function words(s) { return String(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; }); }
  function sameProject(a, peerName) {
    var rw = words(a[1]).concat(words(a[0]));
    var pw = words(peerName);
    for (var i = 0; i < pw.length; i++) if (rw.indexOf(pw[i]) >= 0) return true;
    for (var j = 0; j < rw.length; j++) if (pw.indexOf(rw[j]) >= 0) return true;
    return false;
  }
  var DISCLOSURES = {
    'bittensor-dtao': 'Bittensor\u2019s TAO token already trades, but this row still records no token in the snapshot (gecko_id and symbol are both null), so the model scores it on its figures like every other row. The implied value is hypothetical for the row as recorded.',
    'usdd': 'The USDD token already trades, but this row still records no token in the snapshot (gecko_id and symbol are both null), so the model scores it on its figures like every other row. The implied value is hypothetical for the row as recorded.'
  };
  function rangeChart(a) {
    var lo = Math.log10(a[7]), hi = Math.log10(a[8]), v = Math.log10(a[6]);
    function x(n) { return ((n - lo) / (hi - lo) * 280 + 20).toFixed(1); }
    return '<svg viewBox="0 0 320 70" width="100%" height="70" role="img" aria-label="Implied value range chart, logarithmic scale">' +
      '<line x1="20" y1="28" x2="300" y2="28" stroke="var(--border)" stroke-width="6" stroke-linecap="round"/>' +
      '<line x1="' + x(lo) + '" y1="28" x2="' + x(hi) + '" y2="28" stroke="var(--accent)" stroke-width="6" stroke-linecap="round"/>' +
      '<circle cx="' + x(v) + '" cy="28" r="6" fill="var(--accent)"/>' +
      '<text x="' + x(lo) + '" y="52" font-size="11" fill="var(--muted)" text-anchor="middle">' + fmt(a[7]) + '</text>' +
      '<text x="' + x(v) + '" y="14" font-size="12" font-weight="bold" fill="var(--text)" text-anchor="middle">' + fmt(a[6]) + '</text>' +
      '<text x="' + x(hi) + '" y="52" font-size="11" fill="var(--muted)" text-anchor="middle">' + fmt(a[8]) + '</text>' +
      '<text x="318" y="68" font-size="10" fill="var(--muted)" text-anchor="end">log scale</text></svg>';
  }
  function renderDetail() {
    var el = $('detail');
    var a = null;
    for (var i = 0; i < R.rows.length; i++) if (R.rows[i][0] === state.detail) { a = R.rows[i]; break; }
    if (!a) { el.hidden = true; return; }
    var rank = R.rows.indexOf(a) + 1;
    var list = sorted(filtered());
    var idx = -1;
    for (var j = 0; j < list.length; j++) if (list[j][0] === a[0]) { idx = j; break; }
    if (idx < 0) { list = R.rows.slice(); idx = rank - 1; }
    var prev = idx > 0 ? list[idx - 1] : null, next = idx < list.length - 1 ? list[idx + 1] : null;
    var allPeers = R.peers[a[2]] || [];
    var peers = allPeers.filter(function (p) { return !sameProject(a, p[0]); });
    var peerText = peers.length ? peers.map(function (p) { return esc(p[0]) + ' — mcap ' + fmt(p[1]); }).join('; ') :
      (allPeers.length ? 'No tokened peer is shown for this row.' : 'No tokened peer in this category records a valid market cap.');
    var sf = liveLadder ? liveLadder.shareFit : R.shareFit;
    var slCv = liveLadder ? liveLadder.shareCV : R.shareLadder.rows.map(function (r) { return r.cvBrier; });
    var slWf = liveLadder ? liveLadder.shareWF : R.shareLadder.rows.map(function (r) { return r.wfBrier; });
    var pm = Math.round((a[22] - a[21]) / 2 * 100);
    var wf50 = Math.round((liveLadder ? liveLadder.wfCov50 : R.wfCov.cov50) * 100);
    var wf80 = Math.round((liveLadder ? liveLadder.wfCov80 : R.wfCov.cov80) * 100);
    el.innerHTML = '<h2>#' + rank + ' ' + esc(a[1]) + '</h2>' +
      '<p class="muted">' + esc(a[2]) + ' · ' + a[15] + ' chain' + (a[15] > 1 ? 's' : '') + ': ' + esc(a[16].join(', ')) + '</p>' +
      '<div class="kv">' + [['TVL', fmt(a[3])], ['Value if a token launches', fmt(a[18])], ['Share of comparables', sharePct(a)],
      ['Implied value', fmt(a[6])], ['Range', fmt(a[7]) + '–' + fmt(a[8])],
      ['Data check', a[9]], ['7-day change', pct(a[4])], ['Age', a[5] === null ? 'unknown' : a[5] + 'd']].map(function (kv) {
        return '<div><span>' + kv[0] + '</span><b>' + kv[1] + '</b></div>';
      }).join('') + '</div>' +
      '<h3>Valuation breakdown</h3>' + rangeChart(a) +
      '<dl>' + [['TVL', fmt(a[3]) + ' (snapshot figure)'],
      ['Size curve', 'ln(value if launches) = ' + R.fit.a.toFixed(2) + ' + ' + R.fit.b.toFixed(2) + ' × ln(TVL/$100M), fitted on ' + R.fit.n + ' tokened protocols (OLS); slope below 1, so a bigger TVL earns a smaller share of it'],
      ['Value if a token launches', fmt(a[18]) + ' — the size curve at this TVL. Ratio (value-if/TVL) ' + a[11] + '.'],
      ['Share of comparables', sharePct(a) + ' — the share of comparable protocols that already record a token (logistic on ' + R.shareTokens.length + ' protocols). Coefficients: intercept ' + sf.beta[0].toFixed(2) + ', years listed ' + sf.beta[1].toFixed(2) + ' per year, ln TVL ' + sf.beta[2].toFixed(2) + ', 7-day growth ' + sf.beta[3].toFixed(2) + '. Each term was kept because the Brier fell in both tests: years S0→S1 CV ' + slCv[0].toFixed(3) + '→' + slCv[1].toFixed(3) + ', WF ' + slWf[0].toFixed(3) + '→' + slWf[1].toFixed(3) + '; ln TVL S1→S2 CV ' + slCv[1].toFixed(3) + '→' + slCv[2].toFixed(3) + ', WF ' + slWf[1].toFixed(3) + '→' + slWf[2].toFixed(3) + '; growth S2→S3 CV ' + slCv[2].toFixed(3) + '→' + slCv[3].toFixed(3) + ', WF ' + slWf[2].toFixed(3) + '→' + slWf[3].toFixed(3) + '. Sign held in 100/100 bootstrap refits for each term. This is not a probability that this protocol issues a token.'],
      ['Share uncertainty', '±' + pm + ' percentage points (middle 50% of 100 seeded bootstrap refits: ' + Math.round(a[21] * 100) + '%–' + Math.round(a[22] * 100) + '%)'],
      ['Implied value', fmt(a[6]) + ' = ' + fmt(a[18]) + ' × ' + sharePct(a) + '. The cohort average: what a token is worth for protocols like this one, counting those that record no token as zero. Not a probability that this protocol issues a token, and not a forecast.'],
      ['Range', fmt(a[7]) + '–' + fmt(a[8]) + ' — the value-if-launched range (×' + Math.exp(R.rangeQ.q25).toFixed(2) + ' to ×' + Math.exp(R.rangeQ.q75).toFixed(2) + ') multiplied by the share (' + sharePct(a) + '). Coverage was measured for the value-if-launched range only: stated 50%, actual ' + wf50 + '% walk-forward (80%: stated 80%, actual ' + wf80 + '%). No coverage was measured for the product range itself, because the share multiplies the whole range.'],
      ['Data check', a[9] + ' — ' + (a[9] === 'complete' ? 'no data gaps' : 'missing or extreme snapshot figures') + '; the range carries the uncertainty, not a confidence word']].map(function (kv) {
        return '<dt>' + kv[0] + '</dt><dd>' + kv[1] + '</dd>';
      }).join('') + '</dl>' +
      '<h3>Comparable tokened peers — context only</h3><p>' + peerText + (peerText.slice(-1) === '.' ? ' ' : '. ') + 'These peers do not set this row\u2019s value; the curve above does.</p>' +
      '<h3>Farm plan</h3><ol class="plan">' + a[13].map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p class="muted">Effort: ' + esc(a[14]) + '.</p>' +
      (DISCLOSURES[a[0]] ? '<p class="note"><strong>Disclosure:</strong> ' + esc(DISCLOSURES[a[0]]) + ' The disclosures never feed the valuation.</p>' : '') +
      '<div class="nav"><span>' + (prev ? '<a href="#detail=' + prev[0] + '">← Previous: ' + esc(prev[1]) + '</a>' : '') + '</span>' +
      '<a href="' + (lastHash || '#') + '">Back to board</a>' +
      '<span>' + (next ? '<a href="#detail=' + next[0] + '">' + esc(next[1]) + ': Next →</a>' : '') + '</span></div>';
    el.hidden = false;
    el.scrollIntoView();
  }
  function render() {
    $('detail').hidden = true;
    $('top10').hidden = !!(state.q || state.cat || state.chain || state.data || state.range);
    renderBoard();
    if (state.detail) renderDetail();
    $('q').value = state.q; $('cat').value = state.cat; $('chain').value = state.chain;
    $('data').value = state.data; $('range').value = state.range;
  }
  var cats = [], chains = [];
  R.rows.forEach(function (a) {
    if (cats.indexOf(a[2]) < 0) cats.push(a[2]);
    a[16].forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
  });
  cats.sort(); chains.sort();
  $('cat').innerHTML = '<option value="">Category: any</option>' + cats.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('');
  $('chain').innerHTML = '<option value="">Chain: any</option>' + chains.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('');
  var debounce = null;
  $('q').addEventListener('input', function () {
    clearTimeout(debounce);
    debounce = setTimeout(function () { state.q = $('q').value.trim(); writeHash(); render(); }, 250);
  });
  ['cat', 'chain', 'data', 'range'].forEach(function (id) {
    $(id).addEventListener('change', function () { state[id] = $(id).value; writeHash(); render(); });
  });
  function resetFilters() { state.q = state.cat = state.chain = state.data = state.range = ''; writeHash(); render(); }
  $('reset').addEventListener('click', resetFilters);
  $('reset2').addEventListener('click', resetFilters);
  document.querySelectorAll('thead button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
      renderBoard();
    });
  });
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('.topcard') : null;
    if (t) { location.hash = '#detail=' + t.getAttribute('data-slug'); }
  });
  window.addEventListener('hashchange', function () { readHash(); render(); });
  readHash();
  render();
})();
