(function () {
  'use strict';
  var R = window.RADAR, wl = [];
  var fmt = window.RadarModel.fmtUsd;
  var $ = function (id) { return document.getElementById(id); };
  $('app').innerHTML = R.pageTpl;
  var cs = document.createElement('style'); cs.textContent = R.cssTpl; document.head.appendChild(cs);
  var th = $('theme'), D = document.documentElement;
  function st(t) { try { localStorage.theme = t; } catch (e) { } D.style.colorScheme = t; }
  th.onclick = function () { var c = D.style.colorScheme; st(c === 'dark' ? 'light' : c === 'light' ? 'dark' : matchMedia('(prefers-color-scheme:dark)').matches ? 'light' : 'dark'); };
  try { st(localStorage.theme || ''); } catch (e) { }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function stag(t) { return String(t).replace(/(\$[0-9.]+[BM]|[+-]?[0-9.]+%|\([0-9]+d|[0-9]+d) S/g, '$1 <span class="stag">S</span>'); }
  function pct(v) { return v === null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function sharePct(a) { return Math.round(a[17] * 100) + '%'; }
  function TR2(cs, m, w) { return '<tr' + (w ? ' class="winner"' : '') + '>' + cs.map(function (c, i) { return '<td' + (m[i] === '1' ? ' class="num"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }
  function TB(hs, rs, m, wi, cl, tb) { return '<table' + (cl ? ' class="' + cl + '"' : '') + '><thead><tr>' + hs.map(function (h, i) { return '<th' + (m[i] === '1' ? ' class="num"' : '') + '>' + h + '</th>'; }).join('') + '</tr></thead><tbody' + (tb ? ' id="' + tb + '"' : '') + '>' + rs.map(function (r, i) { return TR2(r, m, i === wi); }).join('') + '</tbody></table>'; }
  function evTable(t) { return '<div><h3>' + t[0] + '</h3><div class="tablewrap">' + TB(t[1], [], '0' + '1'.repeat(t[1].length - 1), -1, '', t[2]) + '</div></div>'; }
  function fmtT(t, vs) { return t.replace(/~(\d+)~/g, function (m, i) { return vs[+i]; }); }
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
  var funnel = [c.protocols, c.tokSet, c.protocols - c.tokSet, ex.category + ex.word + ex.exchange + ex.version, c.heldOut, c.board].map(function (v, i) { return [v, R.funnelLabels[i]]; });
  $('funnel-list').innerHTML = funnel.map(function (f) {
    return '<li><b>' + f[0] + '</b> <span>' + f[1] + '</span></li>';
  }).join('');
  $('coverage').textContent = 'Watchlist ' + c.watchlistOnBoard + '/' + c.watchlist + '.';
  var tokValid = R.tokened.filter(function (t) { return t[3] !== null; }).length;
  var bkCounts = [c.watchlistOnBoard, c.outsideWatchlist, c.heldOut, tokValid, c.tokSet - tokValid, ex.category, ex.version, ex.word, ex.exchange, c.dupExcluded];
  var bk = R.acctMeta.map(function (m, i) { return [bkCounts[i], m[0], m[1]]; });
  var bx = 0, bsum = 0;
  var rects = bk.map(function (b) { var r = '<rect x="' + bx + '" y="0" width="' + b[0] + '" height="20" style="fill:' + b[2] + '"/>'; bx += b[0]; bsum += b[0]; return r; }).join('');
  function acctItem(b) { return '<span style="color:' + b[2] + '">■</span> ' + b[0] + ' ' + b[1]; }
  var acctLegend = bk.slice(0, 5).map(acctItem).join(' · ');
  var screenLegend = bk.slice(5).map(acctItem).join(' · ');
  $('acct').innerHTML = fmtT(R.acctTpl, [rects, acctLegend, screenLegend, bsum, c.protocols, bsum === c.protocols ? ' ✓.' : ' — MISMATCH.']);
  var gaps = R.rows.filter(function (a) { return a[9] !== 'complete'; }).length;
  $('conf-note').textContent = fmtT(R.confNoteTpl, [gaps, R.rows.length]);
  var M = window.RadarModel;
  var liveLadder = null;
  function hashStr(s) { var x = 0; for (var i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x.toString(16); }
  function liveProof() {
    function zip(a, ks) { return a.map(function (r) { var o = {}; ks.forEach(function (k, i) { o[k] = r[i]; }); return o; }); }
    var toks = zip(R.fitTokens, ['tvl', 'mcap', 'ageDays', 'slug', 'category', 'chg', 'nchains']);
    var liveFit = M.fitSizeCurve(toks);
    var liveLoo = M.looStats(toks);
    var rs = liveLoo.residuals.slice().sort(function (x, y) { return x - y; });
    var lq25 = M.quantile(rs, 0.25), lq75 = M.quantile(rs, 0.75);
    var lq10 = M.quantile(rs, 0.10), lq90 = M.quantile(rs, 0.90);
    var liveWf = M.wfCov(toks, lq25, lq75, lq10, lq90);
    var shRows = zip(R.shareTokens, ['tvl', 'ageDays', 'chg', 'nchains', 'category', 'y', 'listed', 'slug']);
    var liveShare = M.fitShare(shRows, 3);
    var ladder = R.shareLadder;
    var shBySlug = {};
    R.rows.forEach(function (a) { shBySlug[a[0]] = { tvl: a[3], ageDays: (a[12] || '').indexOf('age-low-confidence') < 0 ? a[5] : null, chg: a[4], nchains: a[15], category: a[2] }; });
    var match = 0, shareMatch = 0;
    for (var i = 0; i < R.rows.length; i++) {
      if (Math.round(M.predictSize(liveFit, R.rows[i][3])) === R.rows[i][18]) match++;
      if (Math.round(M.shareOf(liveShare, shBySlug[R.rows[i][0]]) * 10000) / 10000 === R.rows[i][17]) shareMatch++;
      if (R.rows[i][10].indexOf('watchlist') >= 0) wl.push(i + 1);
    }
    var ex = R.counts.excluded;
    var ledger = R.counts.tokSet + (ex.category + ex.word + ex.exchange + ex.version) + R.counts.heldOut + R.counts.dupExcluded + R.counts.board;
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
    function pc(x) { return Math.round(x * 100) + '%'; }
    $('proof-line').innerHTML = fmtT(R.proofTpl, [p.match + '/' + p.total, p.shareMatch + '/' + p.total, p.total, p.ledger, p.m2.toFixed(2), p.m1.toFixed(2), pc(p.wfCov50), p.sealOk ? 'yes' : 'no', (ms / 1000).toFixed(2), R.seal]);
    var ladSuf = R.recordedLadder.suf;
    var ladRec = R.recordedLadder.rec;
    function ladVal(i) {
      if (i === 1) return { loo: p.m1, wf: p.wfM1 };
      if (i === 2) return { loo: p.m2, wf: p.wfM2 };
      if (i === 7) return { loo: ladRec.MP[0], wf: ladRec.MP[1] };
      var r = ladRec['M' + i];
      return { loo: r[0], wf: r[1] };
    }
    var ladWin = 1;
    for (var k = 2; k < 7; k++) { var a = ladVal(k - 1), b = ladVal(k); if (b.loo < a.loo && b.wf < a.wf) ladWin = k; else break; }
    liveLadder.ladWin = ladWin;
    $('evidence-loo').innerHTML = ladSuf.map(function (s, i) {
      var r = ladVal(i);
      var dag = (i === 1 || i === 2) ? '' : '†';
      return TR2([(i === 7 ? 'MP' : 'M' + i) + ' ' + s, '×' + r.loo.toFixed(2) + dag, '×' + r.wf.toFixed(2) + dag], '011', i === ladWin);
    }).join('');
    $('evidence-note').textContent = fmtT(R.evNoteTpl, [p.wfTrain, p.wfTest]);
    var sl = p.ladder.rows;
    var slNames = R.slNames;
    $('evidence-share').innerHTML = sl.map(function (r) {
      return TR2([slNames[r.stage], r.cvBrier.toFixed(3) + '†', r.wfBrier.toFixed(3) + '†', r.aucCv.toFixed(3) + '†', r.aucWf.toFixed(3) + '†', r.sign === null ? '—' : r.sign + '/100†', r.verdict], '0111111', r.stage === p.ladder.winner);
    }).join('');
    var sf = p.shareFit;
    $('share-note').textContent = fmtT(R.shareNoteTpl, [R.shareTokens.length, p.ladder.wfTrain, p.ladder.wfN, sf.beta[0].toFixed(2), sf.beta[1].toFixed(2), sf.beta[2].toFixed(2), sf.beta[3].toFixed(2), sf.medY.toFixed(2)]);
    $('evidence-cov').innerHTML =
      TR2(['50% interval', '50%', pc(p.looCov50), pc(p.wfCov50)], '0111') +
      TR2(['80% interval', '80%', pc(p.looCov80), pc(p.wfCov80)], '0111');
    renderCalib();
  }
  function renderCalib() {
    var s = '';
    R.calibBins.forEach(function (b, j) {
      var n = b[0], pr = b[1], ob = b[2], x = j * 56;
      s += '<rect x="' + (x + 4) + '" y="' + ((100 - pr * 90) | 0) + '" width="24" height="' + ((pr * 90) | 0) + '" style="fill:var(--dot)"/><rect x="' + (x + 30) + '" y="' + ((100 - ob * 90) | 0) + '" width="24" height="' + ((ob * 90) | 0) + '" fill="currentColor"/><text x="' + (x + 28) + '" y="112" font-size="9" text-anchor="middle">' + (n || '—') + '</text>';
    });
    $('calib').innerHTML = '<h3>Calibration — share by bin (held-out 5-fold †)</h3><svg viewBox="0 0 560 118" role="img"><g font-size="10">' + s + '</g></svg><p class="muted">Blue: predicted; dark: observed. Number: rows in the bin. † Recorded bins from the V9 audit.</p>';
  }
  $('ev-intro').textContent = R.evIntro;
  $('f2').textContent = R.f2;
  $('range-note').textContent = R.rangeNote;
  $('evgrid').innerHTML = R.evTables.map(evTable).join('');
  renderProof();
  function renderChart() {
    var ft = R.fitTokens, f = R.fit, q = R.rangeQ;
    var a = 99, b = -99, c = 99, d = -99;
    ft.forEach(function (t) { var x = Math.log10(t[0]), y = Math.log10(t[1]); if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; });
    var x0 = Math.floor(a), x1 = Math.ceil(b), y0 = Math.floor(c), y1 = Math.ceil(d);
    var W = 1100, H = 170, L = 52, B = 34, T = 8, Rr = 8;
    function X(v) { return L + (v - x0) / (x1 - x0) * (W - L - Rr); }
    function Y(v) { return H - B - (v - y0) / (y1 - y0) * (H - T - B); }
    function F(v) { return v.toFixed(1); }
    function curve(tvl, dq) { return (f.a + f.b * Math.log(tvl / 1e8) + dq) / Math.LN10; }
    function tick(e) { return e >= 9 ? '$' + Math.pow(10, e - 9) + 'B' : e >= 6 ? '$' + Math.pow(10, e - 6) + 'M' : '$' + Math.pow(10, e - 3) + 'K'; }
    var up = [], dn = [], cv = [], i, tv;
    for (i = 0; i <= 20; i++) {
      tv = Math.pow(10, x0 + (x1 - x0) * i / 20);
      up.push(F(X(Math.log10(tv))) + ',' + F(Y(curve(tv, q.q75))));
      dn.push(F(X(Math.log10(tv))) + ',' + F(Y(curve(tv, q.q25))));
      cv.push(F(X(Math.log10(tv))) + ',' + F(Y(curve(tv, 0))));
    }
    var ax = '';
    for (var e = Math.min(x0, y0); e <= Math.max(x1, y1); e++) {
      if (e >= x0 && e <= x1) ax += '<line x1="' + F(X(e)) + '" y1="' + (H - B) + '" x2="' + F(X(e)) + '" y2="' + (H - B + 4) + '"/><text x="' + F(X(e)) + '" y="' + (H - B + 16) + '" text-anchor="' + (e === x1 ? 'end' : 'middle') + '">' + tick(e) + '</text>';
      if (e > y0 && e <= y1) ax += '<line x1="' + (L - 4) + '" y1="' + F(Y(e)) + '" x2="' + L + '" y2="' + F(Y(e)) + '"/><text x="' + (L - 8) + '" y="' + F(Y(e) + 3) + '" text-anchor="end">' + tick(e) + '</text>';
    }
    var dots = ft.map(function (t) { return '<circle cx="' + F(X(Math.log10(t[0]))) + '" cy="' + F(Y(Math.log10(t[1]))) + '" r="2.5" style="fill:var(--dot)"/>'; }).join('');
    var ranked = R.rows.map(function (a) { return '<circle cx="' + F(X(Math.log10(a[3]))) + '" cy="' + F(Y(curve(a[3], 0))) + '" r="2" fill="none" stroke="currentColor"/>'; }).join('');
    $('chart').innerHTML = fmtT(R.chartTpl, [ax, W / 2, H - 2, up.join(' ') + ' ' + dn.reverse().join(' '), cv.join(' '), dots, ranked]);
  }
  renderChart();
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  $('heldout-reason').textContent = cap(R.heldOutReason) + '.';
  $('method-body').innerHTML = R.method.map(function (p) { return '<p>' + p + '</p>'; }).join('');
  $('heldout-rows').innerHTML = R.heldOut.map(function (h) {
    return TR2([esc(h[1]), esc(h[2]), fmt(h[3]), 'not valued'], '0010');
  }).join('');
  $('excl-note').textContent = fmtT(R.exclNoteTpl, [R.excl.total, R.excl.counts.category, R.excl.counts.word, R.excl.counts.exchange, R.excl.counts.version]);
  $('excl-rows').innerHTML = R.excl.rows.map(function (r) { return TR2([esc(r[0]), esc(r[1]), fmt(r[2]), esc(r[3])], '0010'); }).join('');
  var SC = R.scenario;
  var state = { q: '', cat: '', chain: '', data: '', range: '', verdict: '', tier: '', sort: 'rank', dir: 1, detail: '', sc: { ticket: SC.ticket, drop: SC.drop, tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime } };
  var pins = [];
  var lastHash = '';
  function enc(s) { return String(s).replace(/~/g, '').replace(/#/g, '').replace(/ /g, '_'); }
  function dec(s) { return String(s).replace(/_/g, ' '); }
  function scStr() {
    var d = SC, s = state.sc;
    if (s.ticket === d.ticket && s.drop === d.drop && s.tbill === d.tbill && s.weeks === d.weeks) return '';
    return [s.ticket, s.drop, s.tbill, s.weeks].join('~');
  }
  function writeHash() {
    var f = [state.cat, state.chain, state.data, state.range, state.q, state.verdict, state.tier].map(enc);
    if (state.sort !== 'rank' || state.dir !== 1) f.push(enc(state.sort), String(state.dir));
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
    if (h.indexOf('#filter=') !== 0) { state.q = state.cat = state.chain = state.data = state.range = state.verdict = state.tier = ''; state.sort = 'rank'; state.dir = 1; lastHash = ''; return; }
    lastHash = h;
    var f = h.slice(8).split('~');
    ['cat', 'chain', 'data', 'range', 'q', 'verdict', 'tier'].forEach(function (k, i) { state[k] = i === 0 || i === 1 || i === 4 ? dec(f[i] || '') : f[i] || ''; });
    state.sort = f[7] || 'rank'; state.dir = f[8] === '-1' ? -1 : 1;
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
      if (state.tier === 'watchlist' || state.tier === 'early') { var w = a[10].indexOf('watchlist') >= 0; if (w !== (state.tier === 'watchlist')) return false; }
      if (q && (a[1].toLowerCase().indexOf(q) < 0 && a[0].indexOf(q) < 0)) return false;
      return true;
    });
  }
  var SORT_IDX = R.sortIdx;
  function sortKey(a, k) {
    if (k === 'rank') return R.rows.indexOf(a);
    if (k === 'data') return a[9];
    if (k === 'verdict') return a._verd || '';
    if (k === 'nethour') return a._nph === undefined ? -1e9 : a._nph;
    if (k === 'breakeven') return a._ne === undefined ? -1e9 : a._ne.breakevenNet;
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
  function renderPins() {
    var el = $('pins');
    if (!pins.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<h3>Pinned rows — side by side (max 4)</h3>' + TB(['Protocol', 'Value if', 'Implied', 'Share', 'TVL', '7d', 'Verdict', 'Net/hour', 'Plan'], pins.map(function (s) { for (var i = 0; i < R.rows.length; i++) if (R.rows[i][0] === s) return R.rows[i]; }).map(function (a) { return [esc(a[1]), fmt(a[18]), fmt(a[6]), sharePct(a), fmt(a[3]), pct(a[4]), a._verd || '', nphFmt(a._nph), '$' + a[24][7].toFixed(2) + ' · ' + (a[24][8] + 5) + ' min + ' + a[24][5] + ' wk']; }), '011111010', -1);
  }
  function renderBoard() {
    if (state.tier === 'offlist') {
      $('rows').innerHTML = '';
      $('noshow').hidden = true;
      $('result-count').textContent = R.heldOut.length + ' held out — see below';
      $('heldout').scrollIntoView();
      return;
    }
    var list = sorted(filtered());
    $('rows').innerHTML = list.map(function (a) {
      var rank = R.rows.indexOf(a) + 1, rr = R.rankRange[rank - 1];
      return TR2(['<span title="Rank range ' + rr[0] + '–' + rr[1] + ' from 200 seeded bootstrap refits">' + rank + '</span> <button class="pin" type="button" data-pin="' + a[0] + '">' + (pins.indexOf(a[0]) >= 0 ? '★' : '☆') + '</button>', '<a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a>' +
        (a[10].indexOf('watchlist') >= 0 ? ' ★' : ''), esc(a[2]),
        fmt(a[3]), fmt(a[18]), fmt(a[6]) + bar(a), sharePct(a),
        pct(a[4]), '<span class="chip">' + esc(a[9]) + '</span>', '<span class="chip v' + (a._verd || '?')[0].toLowerCase() + '">' + esc(a._verd || '') + '</span>', a._nph === undefined ? '' : nphFmt(a._nph), a._ne === undefined ? '' : (a._ne.breakevenNet * 100).toFixed(1) + '%'], '100111110011');
    }).join('');
    $('noshow').hidden = list.length > 0;
    $('result-count').textContent = list.length + ' of ' + R.rows.length + ' rows';
    document.querySelectorAll('thead button').forEach(function (b) {
      b.parentElement.setAttribute('aria-sort', b.getAttribute('data-sort') === state.sort ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
    });
  }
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
  function ord(n) { return n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'); }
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
    var allPeers = R.fitTokens.filter(function (t) { return !sameProject(a, t[7]); });
    var near = allPeers.map(function (t) { return { t: t, d: Math.abs(Math.log(t[0] / a[3])) }; }).sort(function (x, y) { return x.d - y.d || (x.t[3] < y.t[3] ? -1 : 1); }).slice(0, 5);
    var sf = liveLadder ? liveLadder.shareFit : R.shareFit;
    var pb = R.tables.playbooks[M.familyOf(a[2], R.tables)];
    var pm = Math.round((a[22] - a[21]) / 2 * 100);
    var wf50 = Math.round((liveLadder ? liveLadder.wfCov50 : R.wfCov.cov50) * 100);
    function le(list, v) { var n = 0; for (var i = 0; i < list.length; i++) if (list[i] <= v) n++; return n; }
    var tv = R.rows.map(function (r) { return r[3]; });
    var cg = R.rows.filter(function (r) { return r[4] !== null; }).map(function (r) { return r[4]; });
    var ag = R.rows.filter(function (r) { return r[5] !== null; }).map(function (r) { return r[5]; });
    var posParts = ['TVL: ' + ord(Math.round(le(tv, a[3]) / R.rows.length * 100)) + ' percentile of ' + R.rows.length];
    if (a[4] !== null) posParts.push('7-day change: ' + ord(le(cg, a[4])) + ' of ' + cg.length);
    if (a[5] !== null) posParts.push('age: ' + ord(le(ag, a[5])) + ' of ' + ag.length);
    posParts.push('share rank ' + (1 + R.rows.filter(function (r) { return r[17] > a[17]; }).length) + ' of ' + R.rows.length);
    posParts.push('value-if rank ' + (1 + R.rows.filter(function (r) { return r[18] > a[18]; }).length) + ' of ' + R.rows.length);
    var rr = R.rankRange[rank - 1];
    posParts.push('rank range ' + rr[0] + '–' + rr[1] + ' of ' + R.rows.length + ' (200 seeded bootstrap refits)');
    var plan = [[fmtT(R.verifyTpl, [a[0], a[1], M.fmtPlanUsd(a[3])]), 0, 5, 0]].concat(a[23]), meta = a[24];
    var waitTotal = 0;
    for (var w = 0; w < plan.length; w++) waitTotal += plan[w][3];
    var ne = a._ne || M.netEconomics(a, state.sc);
    var sc = state.sc;
    var h = a.slice(); h[18] = Math.round(a[18] / 2); var hs = M.netEconomics(h, sc);
    var cc = sc.tbill * sc.weeks / 52, B = ne.fees + cc * a[3] - a[18] * sc.drop, D = B * B - 4 * cc * ne.fees * a[3], t0 = null;
    if (D >= 0 && cc > 0) { var q1 = (-B - Math.sqrt(D)) / (2 * cc), q2 = (-B + Math.sqrt(D)) / (2 * cc); if (q1 > 0) t0 = q1; if (q2 > 0 && (t0 === null || q2 < t0)) t0 = q2; }
    var w0 = ne.drop > ne.fees && sc.tbill > 0 ? (ne.drop - ne.fees) * 52 / (sc.ticket * sc.tbill) : null;
    var whyNot = '', flip = '';
    if (ne.verdict !== 'FARM') {
      var tries = [[0.15, 0, 0], [0.20, 0, 0], [0, 5000, 0], [0, 0, 4]];
      var tnames = R.flipNames;
      for (var fi = 0; fi < 4; fi++) {
        var g = M.netEconomics(a, { ticket: tries[fi][1] || sc.ticket, drop: tries[fi][0] || sc.drop, tbill: sc.tbill, weeks: tries[fi][2] || sc.weeks, valueOfTime: sc.valueOfTime });
        if (g.verdict === 'FARM') { flip = tnames[fi]; break; }
      }
      whyNot = ' — fails ' + (ne.verdict === 'MARGINAL' ? 'net/hour ≥ $10' : 'net > $0 and net/hour ≥ $10') + (flip ? '; flips to FARM at ' + flip : R.noFlip + (10 - ne.netPerHour).toFixed(2) + '/h');
    }
    var peersHtml = near.map(function (p) { var t = p.t; return TR2([esc(t[7]) + (t[8] ? ' (' + esc(t[8]) + ')' : ''), fmt(t[0]), fmt(t[1]), (t[1] / t[0]).toFixed(2), fmt(M.predictSize(R.fit, t[0]))], '01111'); }).join('');
    var mid = (meta[2] + meta[3]) / 2, totTx = 0;
    function when(k, s) { if (k === 6) return 'Weekly, wk 1–' + meta[5]; if (k === 7) return 'After wk ' + meta[5]; return s[3] > 0 ? 'Day 1, +' + s[3] + ' wk wait' : 'Day 1'; }
    function txOf(s) { return s[1] === 0 ? 0 : Math.round(s[1] / mid); }
    var planHtml = '<div class="tablewrap">' + TB(['When', 'What', 'Assumed cost', 'Assumed time', 'Transactions'], plan.map(function (s, k) { var t = txOf(s); totTx += t; return [when(k, s), esc(s[0]), costFmt(s[1]), timeFmt(s[2], s[3]), t + ' tx']; }).concat([['', '<b>Total</b>', '<b>$' + meta[7].toFixed(2) + '</b>', '<b>' + (meta[8] + 5) + ' min + ' + waitTotal + ' wk</b>', '<b>' + totTx + ' tx</b>']]), '00111', -1, 'plan-table') + '</div>';
    var legend = 'S = a figure from the snapshot. Costs are fees only (capital is not a cost). This plan is a scenario that applies only if a token launches; the board does not predict whether or when a token is issued.';
    var gridRows = SC.drops.map(function (d) { return TR2([Math.round(d * 100) + '%'].concat(SC.tickets.map(function (tk) { var g = M.netEconomics(a, { ticket: tk, drop: d, tbill: sc.tbill, weeks: sc.weeks, valueOfTime: sc.valueOfTime }); return (tk === sc.ticket && d === sc.drop ? '● ' : '') + money(g.net); })), '01111'); }).join('');
    el.innerHTML = stag(fmtT(R.detailTpl, [rank, esc(a[1]), esc(a[2]),
      a[15] + ' chain' + (a[15] > 1 ? 's' : '') + ': ' + esc(a[16].join(', ')),
      M.fmtPlanUsd(a[3]) + ' S', R.fit.a.toFixed(2), R.fit.b.toFixed(2), R.fit.n,
      fmt(a[18]), a[11], sharePct(a), R.shareTokens.length,
      sf.beta[0].toFixed(2), sf.beta[1].toFixed(2), sf.beta[2].toFixed(2), sf.beta[3].toFixed(2),
      pm, Math.round(a[21] * 100), Math.round(a[22] * 100),
      fmt(a[6]), fmt(a[18]), sharePct(a), bar(a), fmt(a[7]), fmt(a[8]), wf50,
      a[4] === null ? '—' : pct(a[4]) + ' S',
      a[5] === null ? 'unknown' : a[5] + 'd S',
      posParts.join(' · '), a[9], peersHtml,
      R.disclosures[a[0]] ? '<p class="note"><strong>Disclosure:</strong> ' + esc(R.disclosures[a[0]]) + ' The disclosures never feed the valuation.</p>' : '',
      esc(pb[0]), esc(meta[0]), esc(meta[4]), meta[1], meta[2].toFixed(2), meta[3].toFixed(2),
      planHtml, legend, sc.ticket, Math.round(sc.drop * 100), Math.round(sc.tbill * 100), sc.weeks,
      money(ne.drop), money(ne.fees), money(ne.forgone), money(ne.net), ne.hours.toFixed(1), money(ne.netPerHour),
      ne.verdict + whyNot, sharePct(a), (ne.breakeven * 100).toFixed(1), (ne.breakevenNet * 100).toFixed(1),
      prev ? '<a href="#detail=' + prev[0] + '">← Previous: ' + esc(prev[1]) + '</a>' : '',
      lastHash || '#',
      next ? '<a href="#detail=' + next[0] + '">' + esc(next[1]) + ': Next →</a>' : '', R.rows.length, gridRows,
      money(hs.net), hs.verdict, t0 === null ? 'none' : money(t0), w0 === null ? 'none' : w0.toFixed(1)]));
    el.hidden = false;
    el.scrollIntoView();
  }
  function renderSummary() {
    var p = liveLadder; if (!p) return;
    var q = R.shareQual;
    $('sum-miss').textContent = '×' + p.m2.toFixed(2) + ' LOO · ×' + p.wfM2.toFixed(2) + ' walk-forward';
    $('sum-range').textContent = 'stated 50% · actual ' + Math.round(p.wfCov50 * 100) + '% walk-forward';
    $('sum-share').textContent = 'Brier ' + q.cvBrier.toFixed(3) + ' CV · ' + q.wfBrier.toFixed(3) + ' WF · AUC ' + q.cvAuc.toFixed(3) + ' CV · ' + q.wfAuc.toFixed(3) + ' WF †';
    $('sum-terms').textContent = 'M' + p.ladWin + ' size curve · S' + p.ladder.winner + ' share (years, ln TVL, growth)';
    $('sum-farm').textContent = vCounts.FARM + ' of ' + R.rows.length + ' at $' + state.sc.ticket + ' ticket';
    $('sum-watch').textContent = c.watchlistOnBoard + '/' + c.watchlist + ' watchlist';
  }
  function render() {
    renderChips();
    renderSummary();
    $('detail').hidden = true;
    renderBoard();
    renderPins();
    if (state.detail) renderDetail();
    $('q').value = state.q; $('cat').value = state.cat; $('chain').value = state.chain;
    $('data').value = state.data; $('range').value = state.range;
    $('sc-ticket').value = state.sc.ticket; $('sc-drop').value = state.sc.drop;
    $('sc-tbill').value = state.sc.tbill; $('sc-weeks').value = state.sc.weeks;
    $('sc-drop-r').value = state.sc.drop; $('sc-drop-v').textContent = Math.round(state.sc.drop * 100) + '% drop';
    $('sc-weeks-r').value = state.sc.weeks; $('sc-weeks-v').textContent = state.sc.weeks + ' weeks';
  }
  var cats = [...new Set(R.rows.map(function (a) { return a[2]; }))].sort();
  var chains = [...new Set(R.rows.flatMap(function (a) { return a[16]; }))].sort();
  [['cat', cats, 'Category: any'], ['chain', chains, 'Chain: any'], ['data', R.dataLabels, 'Data check: any']].forEach(function (s) { $(s[0]).innerHTML = '<option value="">' + s[2] + '</option>' + OP(s[1]); });
  $('range').innerHTML = R.rangeOpts.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
  function OP(l, f) { return l.map(function (x) { return '<option' + (f ? ' value="' + x + '">' + f(x) : '>' + esc(x)) + '</option>'; }).join(''); }
  $('sc-ticket').innerHTML = OP(SC.tickets, function (v) { return '$' + v + ' ticket'; });
  $('sc-drop').innerHTML = OP(SC.drops, function (v) { return Math.round(v * 100) + '% drop'; });
  $('sc-tbill').innerHTML = OP(SC.tbills, function (v) { return Math.round(v * 100) + '% T-bill'; });
  $('sc-weeks').innerHTML = OP(SC.horizons, function (v) { return v + ' weeks'; });
  var vCounts = { FARM: 0, MARGINAL: 0, SKIP: 0 };
  function chips(list, cur, attr) { return list.map(function (c) { return '<button type="button" class="chip' + (cur === c[0] ? ' on' : '') + '" data-' + attr + '="' + c[0] + '">' + c[1] + '</button>'; }).join(''); }
  function renderChips() {
    $('chips').innerHTML = chips([['', 'All ' + R.rows.length], ['FARM', 'FARM ' + vCounts.FARM], ['MARGINAL', 'MARGINAL ' + vCounts.MARGINAL], ['SKIP', 'SKIP ' + vCounts.SKIP]], state.verdict, 'v') + ' Tier: ' + chips([['', 'All'], ['watchlist', 'Watchlist'], ['early', 'Early'], ['offlist', 'Off-list']], state.tier, 't') + ' Sort: ' + chips([['rank', 'Rank'], ['nethour', 'Net/hour'], ['share', 'Share']], state.sort, 's');
  }
  function vc(tk, d, s) { var c = [0, 0, 0]; for (var i = 0; i < R.rows.length; i++) { var v = M.netEconomics(R.rows[i], { ticket: tk, drop: d, tbill: s.tbill, weeks: s.weeks }).verdict; c['FMS'.indexOf(v[0])]++; } return 'F' + c[0] + ' M' + c[1] + ' S' + c[2]; }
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
    $('scenario-line').textContent = fmtT(R.scenarioTpl, [sc.ticket, Math.round(sc.drop * 100), Math.round(sc.tbill * 100), sc.weeks, vCounts.FARM, sc.valueOfTime]);
    $('f5note').textContent = fmtT(R.f5noteTpl, [vCounts.FARM, vCounts.MARGINAL, vCounts.SKIP]);
    var nf = R.rows.filter(function (a) { return a._verd === 'MARGINAL'; }).sort(function (a, b) { return b._nph - a._nph; }).slice(0, 8);
    $('nearfarm').innerHTML = '<b>Closest to FARM:</b> ' + nf.map(function (a) { return '<a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a> ' + nphFmt(a._nph) + ' — short $' + (10 - a._nph).toFixed(2) + '/h of the $10/h hurdle'; }).join(' · ');
    $('vmatrix').innerHTML = R.vmatrixCap + TB(['Drop'].concat(SC.tickets.map(function(t){return '$'+t;})), SC.drops.map(function(d){return [Math.round(d*100)+'%'].concat(SC.tickets.map(function(tk){return (tk===sc.ticket&&d===sc.drop?'● ':'')+vc(tk,d,sc);}));}), '01111', -1);
    var best = R.rows.slice().sort(function (a, b) { return b._nph - a._nph; }).slice(0, 3);
    $('best').innerHTML = '<b>Best here:</b> ' + (best[0]._nph > 0 ? best.map(function (r) { return '<a href="#detail=' + r[0] + '">' + esc(r[1]) + '</a> ' + r._verd + ' ' + money(r._nph) + '/h'; }).join(' · ') : R.bestNone);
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
  [['sc-drop-r', 'drop'], ['sc-weeks-r', 'weeks']].forEach(function (pair) {
    $(pair[0]).addEventListener('input', function () { state.sc[pair[1]] = +$(pair[0]).value; writeHash(); recompute(); render(); });
  });
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    var s = b.getAttribute('data-s');
    if (s !== null) { if (state.sort === s) state.dir = -state.dir; else { state.sort = s; state.dir = s === 'rank' ? 1 : -1; } }
    else { var t = b.getAttribute('data-t'); if (t === null) state.verdict = b.getAttribute('data-v'); else state.tier = t; }
    writeHash(); render();
  });
  $('rows').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-pin]') : null;
    if (!b) return;
    var s = b.getAttribute('data-pin'), i = pins.indexOf(s);
    if (i >= 0) pins.splice(i, 1); else if (pins.length < 4) pins.push(s);
    renderBoard(); renderPins();
  });
  function resetFilters() { state.q = state.cat = state.chain = state.data = state.range = state.verdict = state.tier = ''; writeHash(); render(); }
  $('reset').addEventListener('click', resetFilters);
  $('reset2').addEventListener('click', resetFilters);
  var ss = {};
  function srt(list, k, d) { return list.slice().sort(function (x, y) { var a = x[k], b = y[k]; if (a === null) return 1; if (b === null) return -1; return a < b ? -d : a > b ? d : 0; }); }
  var tq = '';
  function renderTrades() {
    var q = tq.toLowerCase();
    var valid = 0, shown = 0, list = [];
    for (var i = 0; i < R.tokened.length; i++) {
      var tr = R.tokened[i];
      if (tr[3] !== null) valid++;
      if (q && tr[0].toLowerCase().indexOf(q) < 0 && tr[1].toLowerCase().indexOf(q) < 0) continue;
      shown++;
      list.push(tr);
    }
    if (ss.trades) list = srt(list, ss.trades[0], ss.trades[1]);
    $('trades-rows').innerHTML = list.map(function (tr) { return TR2([esc(tr[0]), esc(tr[1]), fmt(tr[2]), tr[3] === null ? 'no usable cap' : fmt(tr[3])], '0011'); }).join('');
    $('trades-count').textContent = fmtT(R.tradesCountTpl, [shown, R.tokened.length, valid, R.tokened.length - valid, R.counts.protocols, R.counts.board, R.counts.heldOut]);
  }
  var lq = '';
  function renderLedger() {
    var q = lq.toLowerCase(), list = [], shown = 0;
    for (var i = 0; i < R.ledger.length; i++) {
      var L = R.ledger[i];
      if (q && L[0].toLowerCase().indexOf(q) < 0 && L[1].indexOf(q) < 0 && L[2].toLowerCase().indexOf(q) < 0 && L[3].toLowerCase().indexOf(q) < 0) continue;
      shown++;
      list.push(L);
    }
    if (ss.ledger) list = srt(list, ss.ledger[0], ss.ledger[1]);
    $('ledger-rows').innerHTML = list.map(function (L) { return TR2([esc(L[0]), esc(L[2]), esc(L[3])], '000'); }).join('');
    $('ledger-count').textContent = shown + ' of ' + R.ledger.length + ' · buckets sum to ' + R.ledger.length + ' of ' + c.protocols + ' screened';
  }
  function showTab(w) {
    $('pane-board').hidden = w !== 'board';
    $('pane-trades').hidden = w !== 'trades';
    $('pane-ledger').hidden = w !== 'ledger';
    if (w !== 'board') $('noshow').hidden = true;
    $('tab-board').classList.toggle('on', w === 'board');
    $('tab-trades').classList.toggle('on', w === 'trades');
    $('tab-ledger').classList.toggle('on', w === 'ledger');
    if (w === 'trades') renderTrades();
    if (w === 'ledger') renderLedger();
  }
  $('star-legend').textContent = '★ = on the sealed watchlist (' + R.counts.watchlist + ') · ' + fmtT(R.rankSpanTpl, [wl[0], wl[39], (wl[19] + wl[20]) / 2]);
  $('tab-board').addEventListener('click', function () { showTab('board'); });
  $('tab-trades').addEventListener('click', function () { showTab('trades'); });
  $('tab-ledger').addEventListener('click', function () { showTab('ledger'); });
  $('tq').addEventListener('input', function () { tq = $('tq').value.trim(); renderTrades(); });
  $('lq').addEventListener('input', function () { lq = $('lq').value.trim(); renderLedger(); });
  var EXP_KEYS = R.expKeys;
  function csvEsc(v) { var s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function doExport(fmt) {
    var sc = state.sc;
    var data = sorted(filtered()).map(function (a) {
      return [R.rows.indexOf(a) + 1, a[0], a[1], a[2], a[3], a[18], a[6], a[17], a[4], a[9], a._verd, a._nph === undefined ? null : Math.round(a._nph * 100) / 100, a._ne === undefined ? null : Math.round(a._ne.breakevenNet * 1000) / 10];
    });
    var mo = { snapshot: R.as_of, model: R.modelVersion, seal: R.seal, ticket: sc.ticket, drop: sc.drop, tbill: sc.tbill, weeks: sc.weeks, valueOfTime: sc.valueOfTime, filter: location.hash || 'none' };
    var text, name;
    if (fmt === 'csv') {
      text = Object.keys(mo).map(function (k) { return '# ' + k + ': ' + mo[k]; }).join('\n') + '\n' + EXP_KEYS.join(',') + '\n' + data.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : csvEsc(v); }).join(','); }).join('\n') + '\n';
      name = 'token-radar-board.csv';
    } else {
      text = JSON.stringify({ meta: mo, columns: EXP_KEYS, rows: data }, null, 2) + '\n';
      name = 'token-radar-board.json';
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: fmt === 'csv' ? 'text/csv' : 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  $('exp-csv').addEventListener('click', function () { doExport('csv'); });
  $('exp-json').addEventListener('click', function () { doExport('json'); });
  function planBasket() {
    var budget = +$('bk-budget').value || 0, hrs = (+$('bk-hours').value || 0) * state.sc.weeks;
    var byNph = R.rows.slice().sort(function (a, b) { return b._nph - a._nph; });
    var picked = [], spent = 0, hours = 0, fees = 0, net = 0, chains = {};
    for (var i = 0; i < byNph.length; i++) {
      var a = byNph[i], ne = a._ne;
      if (!ne || ne.netPerHour <= 0) continue;
      if (spent + state.sc.ticket + ne.fees > budget || hours + ne.hours > hrs) continue;
      picked.push(a); spent += state.sc.ticket + ne.fees; hours += ne.hours; fees += ne.fees; net += ne.net;
      a[16].forEach(function (ch) { chains[ch] = 1; });
    }
    $('bk-out').innerHTML = picked.length ? '<b>' + picked.length + ' rows:</b> ' + picked.map(function (a) { return '<a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a>'; }).join(', ') + '<br>Spent ' + money(spent) + ' of $' + budget + ' · total hours ' + hours.toFixed(1) + ' · fees ' + money(fees) + ' · net ' + money(net) + ' · chains: ' + Object.keys(chains).sort().join(', ') : 'No row fits this budget and hours.';
  }
  $('bk-go').addEventListener('click', planBasket);
  var COLS = R.colKeys;
  document.querySelector('#board thead tr').innerHTML = COLS.map(function (k, i) { return '<th' + (i === 0 || i > 2 && i < 8 || i > 9 ? ' class="num"' : '') + '><button data-sort="' + k + '" type="button">' + R.colLabels[i] + '</button></th>'; }).join('');
  document.querySelectorAll('thead button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (k === null) {
        var tb = b.closest('table').id, kk = +b.getAttribute('data-k'), cur = ss[tb] || [0, 1];
        ss[tb] = cur[0] === kk ? [kk, -cur[1]] : [kk, tb === 'trades' && kk > 1 ? -1 : 1];
        if (tb === 'trades') renderTrades(); else renderLedger();
        return;
      }
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
      writeHash(); renderBoard();
    });
  });
  window.addEventListener('hashchange', function () { readHash(); recompute(); render(); });
  readHash();
  recompute();
  render();
})();
