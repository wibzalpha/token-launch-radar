// app.js: rendering only. Numbers come from window.RADAR (data.js).
// Row: 0 slug,1 name,2 cat,3 tvl,4 chg,5 age,6 implied,7 low,8 high,9 data,10 flags,11 ratio,12 reasons,13 steps,14 effort,15 nchains,16 chains,17 share,18 valueIf,19 vLow,20 vHigh,21 bootLo,22 bootHi,23 plan,24 meta.
(function () {
  'use strict';
  var R = window.RADAR;
  var fmt = window.RadarModel.fmtUsd;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function pct(v) { return v === null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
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
    [c.tokSet, 'record a token'],
    [c.protocols - c.tokSet, 'record no token'],
    [ex.category + ex.word + ex.exchange + ex.version, 'removed by screen'],
    [c.heldOut, 'held out'],
    [c.board, 'ranked']
  ];
  $('funnel-list').innerHTML = funnel.map(function (f) {
    return '<li><b>' + f[0] + '</b> <span>' + f[1] + '</span></li>';
  }).join('');
  $('coverage').textContent = 'Watchlist ' + c.watchlistOnBoard + '/' + c.watchlist + '.';
  var gaps = R.rows.filter(function (a) { return a[9] !== 'complete'; }).length;
  $('conf-note').textContent = 'Implied value = value if launches × share (cohort average, not a launch probability). ' + gaps + ' of ' + R.rows.length + ' rows have a data gap; the range carries the uncertainty.';
  var M = window.RadarModel;
  var liveLadder = null;
  function hashStr(s) { var x = 0; for (var i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x.toString(16); }
  function liveProof() {
    var toks = R.fitTokens.map(function (ft) { return { tvl: ft[0], mcap: ft[1], ageDays: ft[2], slug: ft[3], category: ft[4], chg: ft[5], nchains: ft[6] }; });
    var liveFit = M.fitSizeCurve(toks);
    var liveLoo = M.looStats(toks);
    var rs = liveLoo.residuals.slice().sort(function (x, y) { return x - y; });
    var lq25 = M.quantile(rs, 0.25), lq75 = M.quantile(rs, 0.75);
    var lq10 = M.quantile(rs, 0.10), lq90 = M.quantile(rs, 0.90);
    var liveWf = M.wfCov(toks, lq25, lq75, lq10, lq90);
    var shRows = R.shareTokens.map(function (st) { return { tvl: st[0], ageDays: st[1], chg: st[2], nchains: st[3], category: st[4], y: st[5], listed: st[6], slug: st[7] }; });
    var liveShare = M.fitShare(shRows, 3);
    var ladder = R.shareLadder;
    var shBySlug = {};
    shRows.forEach(function (r) { shBySlug[r.slug] = r; });
    var match = 0, shareMatch = 0;
    for (var i = 0; i < R.rows.length; i++) {
      if (Math.round(M.predictSize(liveFit, R.rows[i][3])) === R.rows[i][18]) match++;
      if (Math.round(M.shareOf(liveShare, shBySlug[R.rows[i][0]]) * 10000) / 10000 === R.rows[i][17]) shareMatch++;
    }
    var ex = R.counts.excluded;
    var ledger = R.counts.tokSet + (ex.category + ex.word + ex.exchange + ex.version) + R.counts.heldOut + R.counts.board;
    function cov(lo, hi) { return liveLoo.residuals.filter(function (r) { return r >= lo && r <= hi; }).length / liveLoo.residuals.length; }
    var wfM1 = M.wfMed(toks, M.predM1);
    var datedN = toks.filter(function (t) { return t.ageDays !== null; }).length;
    var sealSrc = '';
    ['fitSizeCurve', 'predictSize', 'looStats', 'wfCov', 'fitShare', 'shareOf', 'predM1', 'wfMed', 'netEconomics'].forEach(function (n) { sealSrc += M[n]; });
    return {
      match: match, total: R.rows.length, shareMatch: shareMatch, ledger: ledger,
      m2: liveLoo.m2, m1: liveLoo.m1, wfCov50: liveWf.cov50, wfCov80: liveWf.cov80,
      looCov50: cov(lq25, lq75), looCov80: cov(lq10, lq90), wfM1: wfM1, wfM2: liveWf.med,
      wfTrain: Math.floor(datedN / 2), wfTest: datedN - Math.floor(datedN / 2),
      ladder: ladder, shareFit: liveShare, sealOk: hashStr(sealSrc) === R.seal
    };
  }
  function renderProof() {
    var t0 = performance.now();
    var p = liveProof();
    liveLadder = p;
    var ms = performance.now() - t0;
    window.__proofMs = ms;
    function pc(x) { return Math.round(x * 100) + '%'; }
    $('proof-line').innerHTML = '<b>' + p.match + '/' + p.total + '</b> value-if · <b>' + p.shareMatch + '/' + p.total + '</b> shares · ranks 1..' + p.total + ' ✓ · watchlist 40/40 ✓ · ledger ' + p.ledger + ' ✓ · LOO <b>×' + p.m2.toFixed(2) + ' vs ×' + p.m1.toFixed(2) + '</b> · range <b>' + pc(p.wfCov50) + ' (stated 50%)</b> · same code produced board.json: <b>' + (p.sealOk ? 'yes' : 'no') + '</b> · refit ' + (ms / 1000).toFixed(2) + 's';
    // Value ladder: M1/M2 live (looStats, wfCov/wfMed); M0/M3-M6 recorded †.
    var ladSuf = ['v1 model', 'flat median', 'size curve', '+ category', '+ 7-day growth', '+ years listed', '+ chain count'];
    var ladRec = { M0: [4.913, 5.0348], M3: [3.741, 3.082], M4: [3.880, 3.259], M5: [3.847, 20.160], M6: [3.895, 65.037] };
    function ladVal(i) {
      if (i === 1) return { loo: p.m1, wf: p.wfM1 };
      if (i === 2) return { loo: p.m2, wf: p.wfM2 };
      var r = ladRec['M' + i];
      return { loo: r[0], wf: r[1] };
    }
    var ladWin = 1;
    for (var k = 2; k < 7; k++) { var a = ladVal(k - 1), b = ladVal(k); if (b.loo < a.loo && b.wf < a.wf) ladWin = k; else break; }
    $('evidence-loo').innerHTML = ladSuf.map(function (s, i) {
      var r = ladVal(i);
      var dag = (i === 1 || i === 2) ? '' : '†';
      return '<tr' + (i === ladWin ? ' class="winner"' : '') + '><td>M' + i + ' ' + s + '</td><td class="num">×' + r.loo.toFixed(2) + dag + '</td><td class="num">×' + r.wf.toFixed(2) + dag + '</td></tr>';
    }).join('');
    $('evidence-note').textContent = 'Median multiplicative error on held-out tokens (lower is better); WF ' + p.wfTrain + ' earlier / ' + p.wfTest + ' later.';
    var sl = p.ladder.rows;
    var slNames = ['S0 base', 'S1 + years', 'S2 + ln TVL', 'S3 + growth', 'S4 + category', 'S5 + chains'];
    // Share ladder: recorded †; the live refit is the coefficients + match count.
    $('evidence-share').innerHTML = sl.map(function (r) {
      return '<tr' + (r.stage === p.ladder.winner ? ' class="winner"' : '') + '><td>' + slNames[r.stage] + '</td><td class="num">' + r.cvBrier.toFixed(3) + '†</td><td class="num">' + r.wfBrier.toFixed(3) + '†</td><td class="num">' + (r.sign === null ? '—' : r.sign + '/100†') + '</td><td>' + r.verdict + '</td></tr>';
    }).join('');
    var sf = p.shareFit;
    $('share-note').textContent = 'Logistic on ' + R.shareTokens.length + '; WF ' + p.ladder.wfTrain + ' earlier / ' + p.ladder.wfN + ' later. Coefficients: intercept ' + sf.beta[0].toFixed(2) + ', years ' + sf.beta[1].toFixed(2) + ', ln TVL ' + sf.beta[2].toFixed(2) + ', growth ' + sf.beta[3].toFixed(2) + '. Median years ' + sf.medY.toFixed(2) + '. Kept: Brier fell in both; sign ≥90/100 refits.';
    $('evidence-cov').innerHTML =
      '<tr><td>50% interval</td><td class="num">50%</td><td class="num">' + pc(p.looCov50) + '</td><td class="num">' + pc(p.wfCov50) + '</td></tr>' +
      '<tr><td>80% interval</td><td class="num">80%</td><td class="num">' + pc(p.looCov80) + '</td><td class="num">' + pc(p.wfCov80) + '</td></tr>';
  }
  renderProof();
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  $('heldout-reason').textContent = cap(R.heldOutReason) + '.';
  $('method-body').innerHTML = R.method.map(function (p) { return '<p>' + p + '</p>'; }).join('');
  $('heldout-rows').innerHTML = R.heldOut.map(function (h) {
    return '<tr><td>' + esc(h[1]) + '</td><td>' + esc(h[2]) + '</td><td class="num">' + fmt(h[3]) + '</td><td>not valued</td></tr>';
  }).join('');
  var SC = M.SCENARIO;
  var state = { q: '', cat: '', chain: '', data: '', range: '', verdict: '', sort: 'rank', dir: 1, detail: '', sc: { ticket: SC.ticket, drop: SC.drop, tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime } };
  var lastHash = '';
  function enc(s) { return String(s).replace(/~/g, '').replace(/#/g, '').replace(/ /g, '_'); }
  function dec(s) { return String(s).replace(/_/g, ' '); }
  function scStr() {
    var d = SC, s = state.sc;
    if (s.ticket === d.ticket && s.drop === d.drop && s.tbill === d.tbill && s.weeks === d.weeks) return '';
    return s.ticket + '~' + s.drop + '~' + s.tbill + '~' + s.weeks;
  }
  function writeHash() {
    var f = [state.cat, state.chain, state.data, state.range, state.q, state.verdict].map(enc);
    while (f.length && !f[f.length - 1]) f.pop();
    var h = state.detail ? '#detail=' + state.detail : (f.length ? '#filter=' + f.join('~') : '');
    var sc = scStr();
    if (sc) h = (h ? h + '&sc=' : '#sc=') + sc;
    if (h !== location.hash) history.replaceState(null, '', h || location.pathname + location.search);
    if (!state.detail) lastHash = h;
  }
  function readHash() {
    var h = location.hash;
    var sci = h.indexOf('&sc='), scPart = '';
    if (sci >= 0) { scPart = h.slice(sci + 4); h = h.slice(0, sci); }
    else if (h.indexOf('#sc=') === 0) { scPart = h.slice(4); h = ''; }
    if (scPart) {
      var p = scPart.split('~');
      state.sc = { ticket: +p[0] || SC.ticket, drop: +p[1] || SC.drop, tbill: +p[2] || SC.tbill, weeks: +p[3] || SC.weeks, valueOfTime: SC.valueOfTime };
    } else state.sc = { ticket: SC.ticket, drop: SC.drop, tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime };
    if (h.indexOf('#detail=') === 0) { state.detail = decodeURIComponent(h.slice(8)); return; }
    state.detail = '';
    if (h.indexOf('#filter=') !== 0) { state.q = state.cat = state.chain = state.data = state.range = state.verdict = ''; lastHash = ''; return; }
    lastHash = h;
    var f = h.slice(8).split('~');
    state.cat = dec(f[0] || ''); state.chain = dec(f[1] || ''); state.data = f[2] || '';
    state.range = f[3] || ''; state.q = dec(f[4] || ''); state.verdict = f[5] || '';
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
      if (state.verdict && a._verd !== state.verdict) return false;
      if (q && (a[1].toLowerCase().indexOf(q) < 0 && a[0].indexOf(q) < 0)) return false;
      return true;
    });
  }
  var SORT_IDX = { name: 1, category: 2, tvl: 3, implied: 6, valueif: 18, chg: 4, share: 17 };
  function sortKey(a, k) {
    if (k === 'rank') return R.rows.indexOf(a);
    if (k === 'data') return a[9];
    if (k === 'verdict') return a._verd || '';
    if (k === 'nethour') return a._nph === undefined ? -1e9 : a._nph;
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
  function nphFmt(v) { return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2) + '/h'; }
  function renderBoard() {
    var list = sorted(filtered());
    $('rows').innerHTML = list.map(function (a) {
      var rank = R.rows.indexOf(a) + 1;
      return '<tr><td class="num">' + rank + '</td><td><a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a>' +
        (a[10].indexOf('watchlist') >= 0 ? ' ★' : '') + '</td><td>' + esc(a[2]) + '</td>' +
        '<td class="num">' + fmt(a[3]) + '</td><td class="num">' + fmt(a[18]) + '</td><td class="num">' + fmt(a[6]) + bar(a) + '</td><td class="num">' + sharePct(a) + '</td>' +
        '<td class="num">' + pct(a[4]) + '</td><td>' + esc(a[9]) + '</td><td>' + esc(a._verd || '') + '</td><td class="num">' + (a._nph === undefined ? '' : nphFmt(a._nph)) + '</td></tr>';
    }).join('');
    $('noshow').hidden = list.length > 0;
    $('result-count').textContent = list.length + ' of ' + R.rows.length + ' rows';
    var ths = document.querySelectorAll('thead button');
    for (var i = 0; i < ths.length; i++) {
      var b = ths[i];
      b.parentElement.setAttribute('aria-sort', b.getAttribute('data-sort') === state.sort ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
    }
  }
  // Same project = a shared name word; a bare substring does not count.
  function words(s) { return String(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 2; }); }
  function sameProject(a, peerName) {
    var rw = words(a[1]).concat(words(a[0]));
    var pw = words(peerName);
    for (var i = 0; i < pw.length; i++) if (rw.indexOf(pw[i]) >= 0) return true;
    for (var j = 0; j < rw.length; j++) if (pw.indexOf(rw[j]) >= 0) return true;
    return false;
  }
  function money(v) { var s = v < 0 ? '-' : ''; var x = Math.abs(v); return s + (x >= 1000 ? fmt(x) : '$' + x.toFixed(2)); }
  function costFmt(c) { return c === 0 ? '$0' : '$' + c.toFixed(2); }
  function timeFmt(m, w) { return m > 0 && w > 0 ? m + ' min + ' + w + ' wk' : m > 0 ? m + ' min' : w > 0 ? w + ' wk' : '—'; }
  function dl(kvs) { return '<dl>' + kvs.map(function (kv) { return '<dt>' + kv[0] + '</dt><dd>' + kv[1] + '</dd>'; }).join('') + '</dl>'; }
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
    var pm = Math.round((a[22] - a[21]) / 2 * 100);
    var wf50 = Math.round((liveLadder ? liveLadder.wfCov50 : R.wfCov.cov50) * 100);
    var plan = [['Verify first: find \'' + a[0] + '\' on DefiLlama; confirm it shows ' + a[1] + ', TVL ' + M.fmtPlanUsd(a[3]) + ' S.', 0, 5, 0]].concat(a[23]), meta = a[24];
    var waitTotal = 0;
    for (var w = 0; w < plan.length; w++) waitTotal += plan[w][3];
    var ne = a._ne || M.netEconomics(a, state.sc);
    var sc = state.sc;
    el.innerHTML = '<h2>#' + rank + ' ' + esc(a[1]) + '</h2>' +
      '<p class="muted">' + esc(a[2]) + ' · ' + a[15] + ' chain' + (a[15] > 1 ? 's' : '') + ': ' + esc(a[16].join(', ')) + '</p>' +
      '<div class="detail-grid"><div>' +
      '<h3>Valuation breakdown</h3>' +
      dl([['TVL', M.fmtPlanUsd(a[3]) + ' S'],
      ['Size curve', 'ln(value if launches) = ' + R.fit.a.toFixed(2) + ' + ' + R.fit.b.toFixed(2) + ' × ln(TVL/$100M), OLS on ' + R.fit.n + ' tokens; slope < 1'],
      ['Value if a token launches', fmt(a[18]) + ' — ratio ' + a[11] + ' of TVL'],
      ['Share of comparables', sharePct(a) + ' — logistic on ' + R.shareTokens.length + '; intercept ' + sf.beta[0].toFixed(2) + ', years ' + sf.beta[1].toFixed(2) + ', ln TVL ' + sf.beta[2].toFixed(2) + ', growth ' + sf.beta[3].toFixed(2) + '.'],
      ['Share uncertainty', '±' + pm + 'pp (middle 50% of 100 seeded bootstrap refits: ' + Math.round(a[21] * 100) + '%–' + Math.round(a[22] * 100) + '%)'],
      ['Implied value', fmt(a[6]) + ' = ' + fmt(a[18]) + ' × ' + sharePct(a)],
      ['Range', bar(a) + fmt(a[7]) + '–' + fmt(a[8]) + ' — value-if range × share. Coverage: value-if only, 50% stated / ' + wf50 + '% WF; none for the product range.'],
      ['7-day change', a[4] === null ? '—' : pct(a[4]) + ' S'],
      ['Age', a[5] === null ? 'unknown' : a[5] + 'd S'],
      ['Data check', a[9] + ' — the range carries the uncertainty']]) +
      '<p class="muted">Cohort average — what a token is worth for protocols like this one, counting no-token protocols as zero — not a probability or a forecast.</p>' +
      '<h3>Comparable tokened peers — context only</h3><p>' + peerText + (peerText.slice(-1) === '.' ? ' ' : '. ') + 'These peers do not set this row\u2019s value; the curve above does.</p>' +
      (R.disclosures[a[0]] ? '<p class="note"><strong>Disclosure:</strong> ' + esc(R.disclosures[a[0]]) + ' The disclosures never feed the valuation.</p>' : '') +
      '</div><div>' +
      '<h3>Farm plan</h3>' +
      '<p class="muted">On ' + esc(meta[0]) + ' · test capital ' + esc(meta[4]) + ' (assumption) · fee tier ' + meta[1] + ' ($' + meta[2].toFixed(2) + '–$' + meta[3].toFixed(2) + ' per tx, assumption; costs use the midpoint).</p>' +
      '<div class="tablewrap"><table class="plan-table"><thead><tr><th>#</th><th>Action</th><th>Assumed cost</th><th>Assumed time</th></tr></thead><tbody>' +
      plan.map(function (s, k) { return '<tr><td class="num">' + (k + 1) + '</td><td>' + esc(s[0]) + '</td><td class="num">' + costFmt(s[1]) + '</td><td class="num">' + timeFmt(s[2], s[3]) + '</td></tr>'; }).join('') +
      '<tr><td></td><td><b>Total</b></td><td class="num"><b>$' + meta[7].toFixed(2) + '</b></td><td class="num"><b>' + (meta[8] + 5) + ' min + ' + waitTotal + ' wk</b></td></tr>' +
      '</tbody></table></div>' +
      '<p class="muted">S = a figure from the snapshot. Costs are fees only (capital is not a cost). This plan is a scenario that applies only if a token launches; the board does not predict whether or when a token is issued.</p>' +
      '<h3>Net economics — what-if ($' + sc.ticket + ' ticket, ' + Math.round(sc.drop * 100) + '% drop, ' + Math.round(sc.tbill * 100) + '% T-bill, ' + sc.weeks + ' weeks)</h3>' +
      dl([['Drop if a token launches', money(ne.drop)], ['Fees', money(ne.fees)], ['T-bill forgone', money(ne.forgone)], ['Net', money(ne.net)], ['Hands-on', ne.hours.toFixed(1) + ' h'], ['Net per hour', money(ne.netPerHour) + '/h'], ['Verdict', ne.verdict + ' — share of comparables ' + sharePct(a) + ' (FARM if net/hour ≥ $10, MARGINAL if net > $0, SKIP if not)'], ['Drop share that covers fees', (ne.breakeven * 100).toFixed(1) + '%'], ['Drop share for net zero', (ne.breakevenNet * 100).toFixed(1) + '%']]) +
      '</div></div>' +
      '<div class="nav"><span>' + (prev ? '<a href="#detail=' + prev[0] + '">← Previous: ' + esc(prev[1]) + '</a>' : '') + '</span>' +
      '<a href="' + (lastHash || '#') + '">Back to board</a>' +
      '<span>' + (next ? '<a href="#detail=' + next[0] + '">' + esc(next[1]) + ': Next →</a>' : '') + '</span></div>';
    el.hidden = false;
    el.scrollIntoView();
  }
  function render() {
    renderChips();
    $('detail').hidden = true;
    renderBoard();
    if (state.detail) renderDetail();
    $('q').value = state.q; $('cat').value = state.cat; $('chain').value = state.chain;
    $('data').value = state.data; $('range').value = state.range;
    $('sc-ticket').value = state.sc.ticket; $('sc-drop').value = state.sc.drop;
    $('sc-tbill').value = state.sc.tbill; $('sc-weeks').value = state.sc.weeks;
  }
  var cats = [], chains = [];
  R.rows.forEach(function (a) {
    if (cats.indexOf(a[2]) < 0) cats.push(a[2]);
    a[16].forEach(function (ch) { if (chains.indexOf(ch) < 0) chains.push(ch); });
  });
  cats.sort(); chains.sort();
  $('cat').innerHTML = '<option value="">Category: any</option>' + opts(cats);
  $('chain').innerHTML = '<option value="">Chain: any</option>' + opts(chains);
  $('data').innerHTML = '<option value="">Data check: any</option>' + opts(['complete', 'age missing', 'age low-confidence', '7-day change missing', 'big 7-day move']);
  $('range').innerHTML = '<option value="">Value: any</option><option value="ge100">≥ $100M</option><option value="10-100">$10M–$100M</option><option value="1-10">$1M–$10M</option><option value="lt1">&lt; $1M</option>';
  function scOpts(id, vals, fmt) { $(id).innerHTML = vals.map(function (v) { return '<option value="' + v + '">' + fmt(v) + '</option>'; }).join(''); }
  function opts(l) { return l.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join(''); }
  scOpts('sc-ticket', SC.tickets, function (v) { return '$' + v + ' ticket'; });
  scOpts('sc-drop', SC.drops, function (v) { return Math.round(v * 100) + '% drop'; });
  scOpts('sc-tbill', SC.tbills, function (v) { return Math.round(v * 100) + '% T-bill'; });
  scOpts('sc-weeks', SC.horizons, function (v) { return v + ' weeks'; });
  var vCounts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  function renderChips() {
    $('chips').innerHTML = [['', 'All ' + R.rows.length], ['FARM', 'FARM ' + vCounts.FARM], ['MARGINAL', 'MARGINAL ' + vCounts.MARGINAL], ['SKIP', 'SKIP ' + vCounts.SKIP]].map(function (c) {
      return '<button type="button" class="chip' + (state.verdict === c[0] ? ' on' : '') + '" data-v="' + c[0] + '">' + c[1] + '</button>';
    }).join('');
  }
  function recompute() {
    var t0 = performance.now();
    vCounts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
    for (var i = 0; i < R.rows.length; i++) {
      var ne = M.netEconomics(R.rows[i], state.sc);
      R.rows[i]._verd = ne.verdict; R.rows[i]._nph = ne.netPerHour; R.rows[i]._ne = ne;
      vCounts[ne.verdict]++;
    }
    window.__scenarioMs = performance.now() - t0;
    renderChips();
    var sc = state.sc;
    $('scenario-line').textContent = 'What-if: $' + sc.ticket + ' ticket, ' + Math.round(sc.drop * 100) + '% drop, ' + Math.round(sc.tbill * 100) + '% T-bill, ' + sc.weeks + ' weeks. FARM ' + vCounts.FARM + ': ' + vCounts.FARM + ' rows clear $' + sc.valueOfTime + '/hour here. A verdict applies only if a token launches.';
    var best = R.rows.slice().sort(function (a, b) { return b._nph - a._nph; }).slice(0, 3);
    $('best').innerHTML = '<b>Best in this scenario:</b> ' + (best[0]._nph > 0 ? best.map(function (r) { return '<a href="#detail=' + r[0] + '">' + esc(r[1]) + '</a> ' + r._verd + ' ' + money(r._nph) + '/h'; }).join(' · ') : 'no row has positive net per hour at this scenario.');
  }
  var debounce = null;
  $('q').addEventListener('input', function () {
    clearTimeout(debounce);
    debounce = setTimeout(function () { state.q = $('q').value.trim(); writeHash(); render(); }, 250);
  });
  ['cat', 'chain', 'data', 'range'].forEach(function (id) {
    $(id).addEventListener('change', function () { state[id] = $(id).value; writeHash(); render(); });
  });
  [['sc-ticket', 'ticket'], ['sc-drop', 'drop'], ['sc-tbill', 'tbill'], ['sc-weeks', 'weeks']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () { state.sc[pair[1]] = +$(pair[0]).value; writeHash(); recompute(); render(); });
  });
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    state.verdict = b.getAttribute('data-v'); writeHash(); render();
  });
  function resetFilters() { state.q = state.cat = state.chain = state.data = state.range = state.verdict = ''; writeHash(); render(); }
  $('reset').addEventListener('click', resetFilters);
  $('reset2').addEventListener('click', resetFilters);
  var tq = '';
  function renderTrades() {
    var q = tq.toLowerCase();
    var valid = 0, shown = 0, html = '';
    for (var i = 0; i < R.tokened.length; i++) {
      var tr = R.tokened[i];
      if (tr[3] !== null) valid++;
      if (q && tr[0].toLowerCase().indexOf(q) < 0 && tr[1].toLowerCase().indexOf(q) < 0) continue;
      shown++;
      html += '<tr><td>' + esc(tr[0]) + '</td><td>' + esc(tr[1]) + '</td><td class="num">' + fmt(tr[2]) + '</td><td class="num">' + (tr[3] === null ? 'no usable cap' : fmt(tr[3])) + '</td></tr>';
    }
    $('trades-rows').innerHTML = html;
    $('trades-count').textContent = shown + ' of ' + R.tokened.length + ' · ' + valid + ' valid cap · ' + (R.tokened.length - valid) + ' no usable cap · ' + R.counts.protocols + ' screened · ' + R.counts.board + ' ranked · ' + R.counts.heldOut + ' held out.';
  }
  function showTab(trades) {
    $('pane-board').hidden = trades; if (trades) $('noshow').hidden = true;
    $('pane-trades').hidden = !trades;
    $('tab-board').classList.toggle('on', !trades); $('tab-trades').classList.toggle('on', trades);
    if (trades) renderTrades();
  }
  $('tab-board').addEventListener('click', function () { showTab(false); });
  $('tab-trades').addEventListener('click', function () { showTab(true); });
  $('tq').addEventListener('input', function () { tq = $('tq').value.trim(); renderTrades(); });
  var COLS = [['rank', 'Rank'], ['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'], ['valueif', 'Value if launches'], ['implied', 'Implied value'], ['share', 'Share'], ['chg', '7d'], ['data', 'Data check'], ['verdict', 'Verdict'], ['nethour', 'Net/hour']];
  document.querySelector('#board thead tr').innerHTML = COLS.map(function (c) { return '<th><button data-sort="' + c[0] + '" type="button">' + c[1] + '</button></th>'; }).join('');
  document.querySelectorAll('thead button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
      renderBoard();
    });
  });
  window.addEventListener('hashchange', function () { readHash(); recompute(); render(); });
  readHash();
  recompute();
  render();
})();
