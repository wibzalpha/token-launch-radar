// app.js: rendering only. Numbers come from window.RADAR (data.js).
// Row: 0 slug,1 name,2 cat,3 tvl,4 chg,5 age,6 implied,7 low,8 high,9 data,10 flags,11 ratio,12 reasons,13 steps,14 effort,15 nchains,16 chains,17 share,18 valueIf,19 vLow,20 vHigh,21 bootLo,22 bootHi,23 plan,24 meta.
(function () {
  'use strict';
  var R = window.RADAR, wl = [];
  var fmt = window.RadarModel.fmtUsd;
  var $ = function (id) { return document.getElementById(id); };
  var th = $('theme'), D = document.documentElement;
  function st(t) { try { localStorage.theme = t; } catch (e) { } D.style.colorScheme = t; }
  th.onclick = function () { var c = D.style.colorScheme; st(c === 'dark' ? 'light' : c === 'light' ? 'dark' : matchMedia('(prefers-color-scheme:dark)').matches ? 'light' : 'dark'); };
  try { st(localStorage.theme || ''); } catch (e) { }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  // S tag: a snapshot figure carries " S" (e.g. "$2.75B S", "-2.2% S", "(543d S)", "632d S").
  // In rendered text the S is boxed so "% S:" never reads as a label.
  function stag(t) { return String(t).replace(/(\$[0-9.]+[BM]|[+-]?[0-9.]+%|\([0-9]+d|[0-9]+d) S/g, '$1 <span class="stag">S</span>'); }
  function pct(v) { return v === null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%'; }
  function sharePct(a) { return Math.round(a[17] * 100) + '%'; }
  function N(x) { return '<td class="num">' + x + '</td>'; }
  function C(x) { return '<td>' + x + '</td>'; }
  function TR(cs) { return '<tr>' + cs.join('') + '</tr>'; }
  function TRW(w, cs) { return '<tr' + (w ? ' class="winner"' : '') + '>' + cs.join('') + '</tr>'; }
  function TH(hs) { return '<thead><tr>' + hs.map(function (h, i) { return '<th' + (i ? ' class="num"' : '') + '>' + h + '</th>'; }).join('') + '</tr></thead>'; }
  function evTable(t) { return '<div><h3>' + t[0] + '</h3><div class="tablewrap"><table>' + TH(t[1]) + '<tbody id="' + t[2] + '"></tbody></table></div></div>'; }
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
  var bkCounts = [c.watchlistOnBoard, c.outsideWatchlist, c.heldOut, tokValid, c.tokSet - tokValid, ex.category, ex.version, ex.word, ex.exchange];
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
    shRows.forEach(function (r) { shBySlug[r.slug] = r; });
    var match = 0, shareMatch = 0;
    for (var i = 0; i < R.rows.length; i++) {
      if (Math.round(M.predictSize(liveFit, R.rows[i][3])) === R.rows[i][18]) match++;
      if (Math.round(M.shareOf(liveShare, shBySlug[R.rows[i][0]]) * 10000) / 10000 === R.rows[i][17]) shareMatch++;
      if (R.rows[i][10].indexOf('watchlist') >= 0) wl.push(i + 1);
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
    function pc(x) { return Math.round(x * 100) + '%'; }
    $('proof-line').innerHTML = fmtT(R.proofTpl, [p.match + '/' + p.total, p.shareMatch + '/' + p.total, p.total, p.ledger, p.m2.toFixed(2), p.m1.toFixed(2), pc(p.wfCov50), p.sealOk ? 'yes' : 'no', (ms / 1000).toFixed(2), R.seal]);
    // Value ladder: M1/M2 live (looStats, wfCov/wfMed); M0/M3-M6 recorded †.
    var ladSuf = R.recordedLadder.suf;
    var ladRec = R.recordedLadder.rec;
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
      return TRW(i === ladWin, [C('M' + i + ' ' + s), N('×' + r.loo.toFixed(2) + dag), N('×' + r.wf.toFixed(2) + dag)]);
    }).join('');
    $('evidence-note').textContent = fmtT(R.evNoteTpl, [p.wfTrain, p.wfTest]);
    var sl = p.ladder.rows;
    var slNames = R.slNames;
    // Share ladder: recorded †; the live refit is the coefficients + match count.
    $('evidence-share').innerHTML = sl.map(function (r) {
      return TRW(r.stage === p.ladder.winner, [C(slNames[r.stage]), N(r.cvBrier.toFixed(3) + '†'), N(r.wfBrier.toFixed(3) + '†'), N(r.sign === null ? '—' : r.sign + '/100†'), N(r.verdict)]);
    }).join('');
    var sf = p.shareFit;
    $('share-note').textContent = fmtT(R.shareNoteTpl, [R.shareTokens.length, p.ladder.wfTrain, p.ladder.wfN, sf.beta[0].toFixed(2), sf.beta[1].toFixed(2), sf.beta[2].toFixed(2), sf.beta[3].toFixed(2), sf.medY.toFixed(2)]);
    $('evidence-cov').innerHTML =
      TR([C('50% interval'), N('50%'), N(pc(p.looCov50)), N(pc(p.wfCov50))]) +
      TR([C('80% interval'), N('80%'), N(pc(p.looCov80)), N(pc(p.wfCov80))]);
  }
  $('ev-intro').textContent = R.evIntro;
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
    return TR([C(esc(h[1])), C(esc(h[2])), N(fmt(h[3])), C('not valued')]);
  }).join('');
  var SC = R.scenario;
  var state = { q: '', cat: '', chain: '', data: '', range: '', verdict: '', tier: '', sort: 'rank', dir: 1, detail: '', sc: { ticket: SC.ticket, drop: SC.drop, tbill: SC.tbill, weeks: SC.weeks, valueOfTime: SC.valueOfTime } };
  var lastHash = '';
  function enc(s) { return String(s).replace(/~/g, '').replace(/#/g, '').replace(/ /g, '_'); }
  function dec(s) { return String(s).replace(/_/g, ' '); }
  function scStr() {
    var d = SC, s = state.sc;
    if (s.ticket === d.ticket && s.drop === d.drop && s.tbill === d.tbill && s.weeks === d.weeks) return '';
    return s.ticket + '~' + s.drop + '~' + s.tbill + '~' + s.weeks;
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
    state.cat = dec(f[0] || ''); state.chain = dec(f[1] || ''); state.data = f[2] || '';
    state.range = f[3] || ''; state.q = dec(f[4] || ''); state.verdict = f[5] || ''; state.tier = f[6] || '';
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
      var rank = R.rows.indexOf(a) + 1;
      return TR([N(rank), '<td><a href="#detail=' + a[0] + '">' + esc(a[1]) + '</a>' +
        (a[10].indexOf('watchlist') >= 0 ? ' ★' : '') + '</td>', C(esc(a[2])),
        N(fmt(a[3])), N(fmt(a[18])), N(fmt(a[6]) + bar(a)), N(sharePct(a)),
        N(pct(a[4])), C('<span class="chip">' + esc(a[9]) + '</span>'), C('<span class="chip v' + (a._verd || '?')[0].toLowerCase() + '">' + esc(a._verd || '') + '</span>'), N(a._nph === undefined ? '' : nphFmt(a._nph)), N(a._ne === undefined ? '' : (a._ne.breakevenNet * 100).toFixed(1) + '%')]);
    }).join('');
    $('noshow').hidden = list.length > 0;
    $('result-count').textContent = list.length + ' of ' + R.rows.length + ' rows';
    document.querySelectorAll('thead button').forEach(function (b) {
      b.parentElement.setAttribute('aria-sort', b.getAttribute('data-sort') === state.sort ? (state.dir === 1 ? 'ascending' : 'descending') : 'none');
    });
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
  // ord: 1st/2nd/3rd/4th. Percentile = share at or below; 7d/age rank from
  // the smallest, share/value-if from the largest (rows strictly above).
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
    var plan = [['Verify first: find \'' + a[0] + '\' on DefiLlama; confirm it shows ' + a[1] + ', TVL ' + M.fmtPlanUsd(a[3]) + ' S.', 0, 5, 0]].concat(a[23]), meta = a[24];
    var waitTotal = 0;
    for (var w = 0; w < plan.length; w++) waitTotal += plan[w][3];
    var ne = a._ne || M.netEconomics(a, state.sc);
    var sc = state.sc;
    // The skeleton lives in data.js (R.detailTpl); only values are computed
    // here. The plan table and the S legend stay in app.js (check A2).
    var peersHtml = near.map(function (p) { var t = p.t; return TR([C(esc(t[7]) + (t[8] ? ' (' + esc(t[8]) + ')' : '')), N(fmt(t[0])), N(fmt(t[1])), N((t[1] / t[0]).toFixed(2)), N(fmt(M.predictSize(R.fit, t[0])))]); }).join('');
    var planHtml = '<div class="tablewrap"><table class="plan-table"><thead><tr><th class="num">#</th><th>Action</th><th class="num">Assumed cost</th><th class="num">Assumed time</th></tr></thead><tbody>' +
      plan.map(function (s, k) { return TR([N(k + 1), C(esc(s[0])), N(costFmt(s[1])), N(timeFmt(s[2], s[3]))]); }).join('') +
      TR([N(''), C('<b>Total</b>'), N('<b>$' + meta[7].toFixed(2) + '</b>'), N('<b>' + (meta[8] + 5) + ' min + ' + waitTotal + ' wk</b>')]) +
      '</tbody></table></div>';
    var legend = 'S = a figure from the snapshot. Costs are fees only (capital is not a cost). This plan is a scenario that applies only if a token launches; the board does not predict whether or when a token is issued.';
    // Q2 sensitivity grid: net for each drop share x ticket, live from the
    // same netEconomics function; the current scenario cell is marked ●.
    var gridRows = SC.drops.map(function (d) { return TR([C(Math.round(d * 100) + '%')].concat(SC.tickets.map(function (tk) { var g = M.netEconomics(a, { ticket: tk, drop: d, tbill: sc.tbill, weeks: sc.weeks, valueOfTime: sc.valueOfTime }); return N((tk === sc.ticket && d === sc.drop ? '● ' : '') + money(g.net)); }))); }).join('');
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
      ne.verdict, sharePct(a), (ne.breakeven * 100).toFixed(1), (ne.breakevenNet * 100).toFixed(1),
      prev ? '<a href="#detail=' + prev[0] + '">← Previous: ' + esc(prev[1]) + '</a>' : '',
      lastHash || '#',
      next ? '<a href="#detail=' + next[0] + '">' + esc(next[1]) + ': Next →</a>' : '', R.rows.length, gridRows]));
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
  var cats = [...new Set(R.rows.map(function (a) { return a[2]; }))].sort();
  var chains = [...new Set(R.rows.flatMap(function (a) { return a[16]; }))].sort();
  [['cat', cats, 'Category: any'], ['chain', chains, 'Chain: any'], ['data', R.dataLabels, 'Data check: any']].forEach(function (s) { $(s[0]).innerHTML = '<option value="">' + s[2] + '</option>' + opts(s[1]); });
  $('range').innerHTML = R.rangeOpts.map(function (o) { return '<option value="' + o[0] + '">' + o[1] + '</option>'; }).join('');
  function scOpts(id, vals, fmt) { $(id).innerHTML = vals.map(function (v) { return '<option value="' + v + '">' + fmt(v) + '</option>'; }).join(''); }
  function opts(l) { return l.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join(''); }
  scOpts('sc-ticket', SC.tickets, function (v) { return '$' + v + ' ticket'; });
  scOpts('sc-drop', SC.drops, function (v) { return Math.round(v * 100) + '% drop'; });
  scOpts('sc-tbill', SC.tbills, function (v) { return Math.round(v * 100) + '% T-bill'; });
  scOpts('sc-weeks', SC.horizons, function (v) { return v + ' weeks'; });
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
    $('vmatrix').innerHTML = 'Counts by ticket x drop. Cells: FARM / MARGINAL / SKIP counts. What-if only if a token launches; defaults unchanged.<table>' + TH(['Drop'].concat(SC.tickets.map(function(t){return '$'+t;}))) + SC.drops.map(function(d){return TR([C(Math.round(d*100)+'%')].concat(SC.tickets.map(function(tk){return N((tk===sc.ticket&&d===sc.drop?'● ':'')+vc(tk,d,sc));})));}).join('') + '</table>';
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
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    var s = b.getAttribute('data-s');
    if (s !== null) { if (state.sort === s) state.dir = -state.dir; else { state.sort = s; state.dir = s === 'rank' ? 1 : -1; } }
    else { var t = b.getAttribute('data-t'); if (t === null) state.verdict = b.getAttribute('data-v'); else state.tier = t; }
    writeHash(); render();
  });
  function resetFilters() { state.q = state.cat = state.chain = state.data = state.range = state.verdict = state.tier = ''; writeHash(); render(); }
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
      html += TR([C(esc(tr[0])), C(esc(tr[1])), N(fmt(tr[2])), N(tr[3] === null ? 'no usable cap' : fmt(tr[3]))]);
    }
    $('trades-rows').innerHTML = html;
    $('trades-count').textContent = fmtT(R.tradesCountTpl, [shown, R.tokened.length, valid, R.tokened.length - valid, R.counts.protocols, R.counts.board, R.counts.heldOut]);
  }
  function showTab(trades) {
    $('pane-board').hidden = trades; if (trades) $('noshow').hidden = true;
    $('pane-trades').hidden = !trades;
    $('tab-board').classList.toggle('on', !trades); $('tab-trades').classList.toggle('on', trades);
    if (trades) renderTrades();
  }
  $('star-legend').textContent = '★ = on the sealed watchlist (' + R.counts.watchlist + ') · ' + fmtT(R.rankSpanTpl, [wl[0], wl[39], (wl[19] + wl[20]) / 2]);
  $('tab-board').addEventListener('click', function () { showTab(false); });
  $('tab-trades').addEventListener('click', function () { showTab(true); });
  $('tq').addEventListener('input', function () { tq = $('tq').value.trim(); renderTrades(); });
  // Q1 export: the filtered board as CSV or JSON, with a metadata block
  // (snapshot, model, seal, scenario, filter). Blob download works from
  // file:// (verified in tools/verify-ui.mjs).
  var EXP_KEYS = ['rank', 'slug', 'name', 'category', 'tvl', 'valueIf', 'implied', 'share', 'change7d', 'dataCheck', 'verdict', 'netPerHour', 'netZeroDrop'];
  function csvEsc(v) { var s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function doExport(fmt) {
    var sc = state.sc;
    var data = sorted(filtered()).map(function (a) {
      return [R.rows.indexOf(a) + 1, a[0], a[1], a[2], a[3], a[18], a[6], a[17], a[4], a[9], a._verd, a._nph === undefined ? null : Math.round(a._nph * 100) / 100, a._ne === undefined ? null : Math.round(a._ne.breakevenNet * 1000) / 10];
    });
    var meta = [['snapshot', R.as_of], ['model', R.modelVersion], ['seal', R.seal], ['ticket', sc.ticket], ['drop', sc.drop], ['tbill', sc.tbill], ['weeks', sc.weeks], ['valueOfTime', sc.valueOfTime], ['filter', location.hash || 'none']];
    var text, name;
    if (fmt === 'csv') {
      text = meta.map(function (m) { return '# ' + m[0] + ': ' + m[1]; }).join('\n') + '\n' + EXP_KEYS.join(',') + '\n' + data.map(function (r) { return r.map(function (v) { return v === null || v === undefined ? '' : csvEsc(v); }).join(','); }).join('\n') + '\n';
      name = 'token-radar-board.csv';
    } else {
      var mo = {};
      meta.forEach(function (m) { mo[m[0]] = m[1]; });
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
  var COLS = R.colKeys;
  document.querySelector('#board thead tr').innerHTML = COLS.map(function (k, i) { return '<th' + (i === 0 || i > 2 && i < 8 || i > 9 ? ' class="num"' : '') + '><button data-sort="' + k + '" type="button">' + R.colLabels[i] + '</button></th>'; }).join('');
  document.querySelectorAll('thead button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
      writeHash(); renderBoard();
    });
  });
  window.addEventListener('hashchange', function () { readHash(); recompute(); render(); });
  readHash();
  recompute();
  render();
})();
