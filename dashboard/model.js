// model.js: valuation + share. Same file for page and main.ts. Farm plans
// live in tools/playbooks.mjs (main.ts passes them in as params.stepsFn);
// the page reads the finished steps from data.js, never generates them.
// Implied value = value if a token launches x share of comparables that
// record a token. Value if launches: ln(v) = a + b * ln(TVL/100M), OLS on
// the 128 tokens that trade; b < 1, so value grows slower than TVL. Range
// = central 50% of the leave-one-out residuals of the value-if, times the
// share. Share: logistic on 442 protocols (years, ln TVL, 7-day growth).
(function () {
  'use strict';
  var DEFAULTS = {
    cohortDate: '2025-05-20',
    extremeMovePct: 50,
    fallbackAgeOverride: null
  };
  var EXCLUDED_CATEGORIES = {
    'Bridge': 1, 'Canonical Bridge': 1, 'Liquid Staking': 1,
    'Liquid Restaking': 1, 'Restaked BTC': 1, 'CEX': 1
  };
  var EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
  var WORD_RE = /\b(wrapped|staked|staking)\b/i;
  var VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  function sortedNums(a) { return a.slice().sort(function (x, y) { return x - y; }); }
  function median(a) {
    var s = sortedNums(a);
    if (!s.length) return null;
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return lo === hi ? sorted[lo] : sorted[lo] * (hi - pos) + sorted[hi] * (pos - lo);
  }
  function daysFromCivil(y, m, d) {
    var yy = m <= 2 ? y - 1 : y;
    var era = Math.floor(yy / 400);
    var yoe = yy - era * 400;
    var mp = (m + 9) % 12;
    var doy = Math.floor((153 * mp + 2) / 5) + d - 1;
    var doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function parseDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return daysFromCivil(y, m, d);
  }
  function fmtUsd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return '$' + Math.round(n / 1e6) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function noToken(p) { return p.gecko_id === null && p.symbol === null; }
  function prodExcl(p) {
    if (EXCLUDED_CATEGORIES[p.category]) return 'category';
    if (WORD_RE.test(p.name)) return 'word';
    for (var i = 0; i < EXCHANGE_PREFIXES.length; i++) {
      if (p.name.indexOf(EXCHANGE_PREFIXES[i]) === 0) return 'exchange';
    }
    if (VERSION_RE.test(p.name)) return 'version';
    return null;
  }
  function tokTable(protocols, asOf) {
    var byToken = {};
    var keys = [];
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (noToken(p)) continue;
      var key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
      var t = byToken[key];
      if (!t) { t = byToken[key] = { mcaps: [], maxTvl: 0, row: null }; keys.push(key); }
      if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
      if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.row = p; }
    }
    keys.sort();
    var out = [];
    for (var k = 0; k < keys.length; k++) {
      var tok = byToken[keys[k]];
      if (!tok.mcaps.length || tok.maxTvl <= 0 || !tok.row) continue;
      var listed = parseDay(tok.row.listed_at);
      out.push({ name: tok.row.name, slug: tok.row.slug, category: tok.row.category,
        mcap: median(tok.mcaps), tvl: tok.maxTvl,
        ageDays: listed !== null && asOf !== null ? asOf - listed : null });
    }
    return out;
  }
  function buildPeers(tokens) {
    var sorted = tokens.slice().sort(function (a, b) { return b.mcap - a.mcap; });
    var peers = {};
    for (var i = 0; i < sorted.length; i++) {
      var t = sorted[i];
      if (!peers[t.category]) peers[t.category] = [];
      if (peers[t.category].length < 5) peers[t.category].push([t.name, Math.round(t.mcap)]);
    }
    return peers;
  }
  // OLS ln(mcap) = a + b * ln(TVL/100M), closed form.
  function fitSizeCurve(tokens) {
    var n = tokens.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (var i = 0; i < n; i++) {
      var x = Math.log(tokens[i].tvl / 1e8), y = Math.log(tokens[i].mcap);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    var b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { a: (sy - b * sx) / n, b: b, n: n };
  }
  function predictSize(fit, tvl) { return Math.exp(fit.a + fit.b * Math.log(tvl / 1e8)); }
  // Leave-one-out stats: size curve vs flat median ratio.
  function looStats(tokens) {
    var res = [], e2 = [], e1 = [];
    for (var i = 0; i < tokens.length; i++) {
      var rest = tokens.filter(function (_, j) { return j !== i; });
      var fit = fitSizeCurve(rest);
      var p2 = predictSize(fit, tokens[i].tvl);
      var p1 = tokens[i].tvl * median(rest.map(function (t) { return t.mcap / t.tvl; }));
      var act = tokens[i].mcap;
      res.push(Math.log(act / p2));
      e2.push(Math.max(p2 / act, act / p2));
      e1.push(Math.max(p1 / act, act / p1));
    }
    return { residuals: res, m2: median(e2), m1: median(e1) };
  }
  // Walk-forward coverage: fit earlier half, test later half.
  function wfCov(tokens, q25, q75, q10, q90) {
    var dated = tokens.filter(function (t) { return t.ageDays !== null; })
      .sort(function (a, b) { return b.ageDays - a.ageDays || (a.slug < b.slug ? -1 : 1); });
    var half = Math.floor(dated.length / 2);
    var train = dated.slice(0, half), test = dated.slice(half);
    var fit = fitSizeCurve(train);
    var c50 = 0, c80 = 0;
    for (var i = 0; i < test.length; i++) {
      var pred = predictSize(fit, test[i].tvl);
      var r = Math.log(test[i].mcap / pred);
      if (r >= q25 && r <= q75) c50++;
      if (r >= q10 && r <= q90) c80++;
    }
    return { n: test.length, cov50: c50 / test.length, cov80: c80 / test.length };
  }
  // Share model (V2-B1): logistic P(records a token) on the protocols the
  // product screen leaves in. IRLS, ridge 1.0, 25 fixed iterations.
  function sigmoid(z) { return z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)); }
  function solve(A, b) {
    var n = b.length, M = A.map(function (row, i) { return row.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      var t = M[c], d; M[c] = M[piv]; M[piv] = t; d = M[c][c];
      for (var r2 = 0; r2 < n; r2++) if (r2 !== c) { var f = M[r2][c] / d; for (var k = c; k <= n; k++) M[r2][k] -= f * M[c][k]; }
    }
    return M.map(function (row, i) { return row[n] / M[i][i]; });
  }
  function shareX(r, stage, medY) {
    var x = [1];
    if (stage >= 1) x.push(r.ageDays !== null ? r.ageDays / 365.25 : medY);
    if (stage >= 2) x.push(Math.log(r.tvl / 1e8));
    if (stage >= 3) x.push(r.chg === null ? 0 : Math.max(-50, Math.min(100, r.chg)) / 100);
    if (stage >= 5) x.push(Math.log(Math.max(1, r.nchains)));
    return x;
  }
  function fitShare(train, stage) {
    var medY = median(train.filter(function (r) { return r.ageDays !== null; }).map(function (r) { return r.ageDays / 365.25; })) || 1;
    var X = train.map(function (r) { return shareX(r, stage, medY); });
    var p = X[0].length, beta = [], a, i;
    for (a = 0; a < p; a++) beta.push(0);
    for (var it = 0; it < 25; it++) {
      var H = [], g = [];
      for (a = 0; a < p; a++) { H.push([]); for (var b = 0; b < p; b++) H[a].push(0); g.push(0); }
      for (i = 0; i < X.length; i++) {
        var z = 0; for (a = 0; a < p; a++) z += X[i][a] * beta[a];
        var pr = sigmoid(z), w = Math.max(1e-6, Math.min(0.25, pr * (1 - pr))), e = train[i].y - pr;
        for (a = 0; a < p; a++) { g[a] += X[i][a] * e; for (b = 0; b < p; b++) H[a][b] += X[i][a] * X[i][b] * w; }
      }
      for (var c = 1; c < p; c++) { H[c][c] += 1; g[c] -= beta[c]; }
      var step = solve(H, g);
      for (var d = 0; d < p; d++) beta[d] += step[d];
    }
    var offsets = {};
    if (stage >= 4) {
      var byCat = {};
      for (i = 0; i < train.length; i++) {
        var z3 = 0; for (a = 0; a < p; a++) z3 += X[i][a] * beta[a];
        var pr3 = sigmoid(z3), cc = train[i].category;
        if (!byCat[cc]) byCat[cc] = [];
        byCat[cc].push([train[i].y - pr3, pr3 * (1 - pr3)]);
      }
      for (var cat in byCat) {
        var rs = byCat[cat], mr = 0, mw = 0;
        for (var q = 0; q < rs.length; q++) { mr += rs[q][0]; mw += rs[q][1]; }
        mr /= rs.length; mw /= rs.length;
        var raw = mw > 1e-9 ? mr / mw : 0, wgt = rs.length / (rs.length + 5);
        offsets[cat] = Math.max(-2, Math.min(2, wgt * raw));
      }
    }
    return { beta: beta, medY: medY, offsets: offsets, stage: stage };
  }
  function shareOf(fit, r) {
    var x = shareX(r, fit.stage, fit.medY), z = 0;
    for (var a = 0; a < x.length; a++) z += x[a] * fit.beta[a];
    if (fit.stage >= 4) z += fit.offsets[r.category] || 0;
    return sigmoid(z);
  }
  // Seeded generator (mulberry32), deterministic. Same scheme as the audit
  // (tools/v2b-share.mjs): CV shuffles slug-sorted rows once with seed
  // 20261202 and takes fold i % 10; bootstrap resamples with seeds 2000+.
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function brierOf(preds, ys) {
    var s = 0;
    for (var i = 0; i < ys.length; i++) s += (preds[i] - ys[i]) * (preds[i] - ys[i]);
    return s / ys.length;
  }
  // Live 10-fold CV Brier for stages 0..3 (audit scheme, see above).
  function shareCV(train, maxStage) {
    var rows = train.slice().sort(function (a, b) { return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0); });
    var sh = rows.slice(), r = mulberry(20261202);
    for (var i = sh.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = sh[i]; sh[i] = sh[j]; sh[j] = t; }
    var foldOf = {};
    for (var k = 0; k < sh.length; k++) foldOf[sh[k].slug] = k % 10;
    var out = [];
    for (var stage = 0; stage <= maxStage; stage++) {
      var preds = {}, f;
      for (f = 0; f < 10; f++) {
        var tr = rows.filter(function (x) { return foldOf[x.slug] !== f; });
        var te = rows.filter(function (x) { return foldOf[x.slug] === f; });
        if (stage === 0) {
          var prev = tr.filter(function (x) { return x.y === 1; }).length / tr.length;
          for (var q = 0; q < te.length; q++) preds[te[q].slug] = prev;
        } else {
          var m = fitShare(tr, stage);
          for (var q2 = 0; q2 < te.length; q2++) preds[te[q2].slug] = shareOf(m, te[q2]);
        }
      }
      out.push(brierOf(rows.map(function (x) { return preds[x.slug]; }), rows.map(function (x) { return x.y; })));
    }
    return out;
  }
  // Live walk-forward Brier for stages 0..3: listed rows sorted by listed
  // date (slug tiebreak), train earlier half, test later half.
  function shareWF(train, maxStage) {
    var dated = train.filter(function (x) { return x.listed !== null; })
      .sort(function (a, b) { return a.listed < b.listed ? -1 : (a.listed > b.listed ? 1 : (a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0))); });
    var half = Math.floor(dated.length / 2);
    var tr = dated.slice(0, half), te = dated.slice(half);
    var out = [];
    for (var stage = 0; stage <= maxStage; stage++) {
      var ps;
      if (stage === 0) {
        var prev = tr.filter(function (x) { return x.y === 1; }).length / tr.length;
        ps = te.map(function () { return prev; });
      } else {
        var m = fitShare(tr, stage);
        ps = te.map(function (x) { return shareOf(m, x); });
      }
      out.push(brierOf(ps, te.map(function (x) { return x.y; })));
    }
    return out;
  }
  // Bootstrap IQR of the share for every candidate (100 seeded refits of
  // the stage-3 share model, seeds 2000..2099, same scheme as the audit).
  // Runs at build time in main.ts; the page reads the stored [q25, q75].
  function shareBoot(train, cands) {
    var acc = cands.map(function () { return []; });
    for (var b = 0; b < 100; b++) {
      var r = mulberry(2000 + b), sample = [];
      for (var i = 0; i < train.length; i++) sample.push(train[Math.floor(r() * train.length)]);
      var m = fitShare(sample, 3);
      for (var c = 0; c < cands.length; c++) acc[c].push(shareOf(m, cands[c]));
    }
    return acc.map(function (ps) {
      var s = sortedNums(ps);
      return [quantile(s, 0.25), quantile(s, 0.75)];
    });
  }
  // Share ladder: audit values (tools/v2b-share.mjs). The page refits each
  // row's share live from the same fit; only this table's Brier/sign numbers
  // are carried from the audit, like the value ladder's M0/M3-M6 rows.
  var SHARE_LADDER = { rows: [
    { stage: 0, cvBrier: 0.2493, wfBrier: 0.3523, sign: null, verdict: 'base' },
    { stage: 1, cvBrier: 0.2160, wfBrier: 0.2338, sign: 100, verdict: 'kept' },
    { stage: 2, cvBrier: 0.2123, wfBrier: 0.2255, sign: 100, verdict: 'kept' },
    { stage: 3, cvBrier: 0.2093, wfBrier: 0.2236, sign: 100, verdict: 'kept' },
    { stage: 4, cvBrier: 0.1993, wfBrier: 0.2274, sign: 100, verdict: 'dropped' },
    { stage: 5, cvBrier: 0.2003, wfBrier: 0.2267, sign: 68, verdict: 'not reached' } ],
    winner: 3, wfN: 192, wfTrain: 191 };
  var AUDIT_EVIDENCE = {
    loo: { M0: 4.913, M1: 5.070, M2: 3.399, M3: 3.741, M4: 3.880, M5: 3.847, M6: 3.895 },
    wf: { M0: 5.035, M1: 5.294, M2: 3.009, M3: 3.082, M4: 3.259, M5: 20.160, M6: 65.037 },
    wfTestable: 95, wfTrain: 47, wfTest: 48
  };
  var HELD_OUT_REASON = 'the sealed watchlist leaves this protocol out for a reason the snapshot does not show (likely a product of a protocol that has a token); held out of the ranking, not valued';
  function heldOut(p, floor, watchlist) {
    return noToken(p) && prodExcl(p) === null && p.tvl_usd >= floor && !watchlist[p.slug];
  }
  function buildBoard(snapshot, overrides) {
    var params = {};
    var k;
    for (k in DEFAULTS) params[k] = DEFAULTS[k];
    if (overrides) for (k in overrides) params[k] = overrides[k];
    var protocols = snapshot.protocols, asOf = parseDay(snapshot.as_of), floor = snapshot.floor_usd;
    var watchlist = {};
    for (var wi = 0; wi < snapshot.watchlist.length; wi++) watchlist[snapshot.watchlist[wi]] = 1;
    var tokens = tokTable(protocols, asOf);
    var peers = buildPeers(tokens);
    var candidates = [], held = [], excluded = { category: 0, word: 0, exchange: 0, version: 0 };
    var tokSet = 0;
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (!noToken(p)) { tokSet++; continue; }
      var why = prodExcl(p);
      if (why) { excluded[why]++; continue; }
      if (heldOut(p, floor, watchlist)) held.push(p); else candidates.push(p);
    }
    held.sort(function (a, b) {
      if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
      return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
    });
    var knownAges = [];
    for (var j = 0; j < candidates.length; j++) {
      var d = parseDay(candidates[j].listed_at);
      if (d !== null && asOf !== null) knownAges.push(asOf - d);
    }
    var fbAge = median(knownAges) || 365;
    if (params.fallbackAgeOverride !== null && params.fallbackAgeOverride !== undefined) fbAge = params.fallbackAgeOverride;
    // Fit the size curve once; the range comes from the leave-one-out residuals.
    var fit = fitSizeCurve(tokens);
    var loo = looStats(tokens);
    var resSorted = sortedNums(loo.residuals);
    var q25 = quantile(resSorted, 0.25), q75 = quantile(resSorted, 0.75);
    var q10 = quantile(resSorted, 0.10), q90 = quantile(resSorted, 0.90);
    var wf = wfCov(tokens, q25, q75, q10, q90);
    var shareRows = [];
    for (var i2 = 0; i2 < protocols.length; i2++) {
      var pp = protocols[i2];
      if (prodExcl(pp)) continue;
      var ld = parseDay(pp.listed_at);
      shareRows.push({ slug: pp.slug, tvl: pp.tvl_usd, ageDays: (ld !== null && asOf !== null && pp.listed_at !== params.cohortDate) ? asOf - ld : null, chg: (typeof pp.change_7d === 'number') ? pp.change_7d : null, nchains: Math.max(1, (pp.chains || []).length), category: pp.category, y: noToken(pp) ? 0 : 1, listed: pp.listed_at });
    }
    var shareFit = fitShare(shareRows, 3);
    var DATA_WORDS = { 'age-unknown': 'age missing', 'age-low-confidence': 'age low-confidence', 'change-unknown': '7-day change missing', 'extreme-7d-move': 'big 7-day move' };
    var scored = [];
    for (var s = 0; s < candidates.length; s++) {
      var q = candidates[s];
      var reasons = [], flags = [];
      var pred = predictSize(fit, q.tvl_usd);
      var valueIf = Math.max(1, Math.round(pred));
      var vLow = Math.max(1, Math.round(pred * Math.exp(q25)));
      var vHigh = Math.max(valueIf, Math.round(pred * Math.exp(q75)));
      var chg = (typeof q.change_7d === 'number') ? q.change_7d : null;
      if (chg === null) reasons.push('change-unknown');
      if (chg !== null && Math.abs(chg) >= params.extremeMovePct) reasons.push('extreme-7d-move');
      var listed = parseDay(q.listed_at);
      var ageDays, ageKnown = listed !== null && asOf !== null;
      if (ageKnown) ageDays = asOf - listed; else ageDays = null;
      if (!ageKnown) { reasons.push('age-unknown'); flags.push('age-unknown'); }
      if (q.listed_at === params.cohortDate) { reasons.push('age-low-confidence'); flags.push('age-low-confidence'); }
      if (watchlist[q.slug]) flags.push('watchlist');
      var chains = (q.chains || []).slice().sort();
      var share = Math.round(shareOf(shareFit, { tvl: q.tvl_usd, ageDays: (ageKnown && q.listed_at !== params.cohortDate) ? ageDays : null, chg: chg, nchains: chains.length, category: q.category }) * 10000) / 10000;
      // Implied value = value if a token launches x share of comparables
      // that record a token (the cohort average, D18). The range is the
      // value-if range times the same share (D19).
      var implied = Math.max(1, Math.round(valueIf * share));
      var low = Math.max(1, Math.round(vLow * share));
      var high = Math.max(implied, Math.round(vHigh * share));
      var ratio = Math.round((valueIf / q.tvl_usd) * 10000) / 10000;
      var dataLabel = reasons.length ? reasons.map(function (x) { return DATA_WORDS[x] || x; }).join(' + ') : 'complete';
      scored.push({
        slug: q.slug, name: q.name, category: q.category, tvl: q.tvl_usd, chg: chg,
        ageDays: ageKnown ? ageDays : null, listed: q.listed_at, chains: chains,
        valueIf: valueIf, vLow: vLow, vHigh: vHigh,
        implied: implied, low: low, high: high, data: dataLabel, share: share, reasons: reasons, flags: flags,
        ratio: ratio
      });
    }
    scored.sort(function (a, b) {
      if (b.implied !== a.implied) return b.implied - a.implied;
      if (b.tvl !== a.tvl) return b.tvl - a.tvl;
      return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
    });
    var bootRows = scored.map(function (row) { return { tvl: row.tvl, ageDays: (row.ageDays !== null && row.listed !== params.cohortDate) ? row.ageDays : null, chg: row.chg, nchains: row.chains.length, category: row.category }; });
    var boot = shareBoot(shareRows, bootRows);
    var rows = [], radarRows = [];
    for (var r = 0; r < scored.length; r++) {
      var row = scored[r];
      row.rank = r + 1;
      var plan = params.stepsFn(row, snapshot.as_of);
      row.steps = plan.steps;
      rows.push({ slug: row.slug, name: row.name, rank: row.rank, implied_value_usd: row.implied, farm_steps: row.steps });
      radarRows.push([row.slug, row.name, row.category, row.tvl, row.chg, row.ageDays, row.implied, row.low, row.high, row.data, row.flags.join(','), row.ratio, row.reasons.join(','), row.steps, plan.effort, row.chains.length, row.chains.slice().sort(), row.share, row.valueIf, row.vLow, row.vHigh, Math.round(boot[r][0] * 10000) / 10000, Math.round(boot[r][1] * 10000) / 10000]);
    }
    var heldRows = [];
    for (var h = 0; h < held.length; h++) heldRows.push([held[h].slug, held[h].name, held[h].category, held[h].tvl_usd]);
    var fitTokens = tokens.map(function (t) { return [t.tvl, t.mcap, t.ageDays, t.slug]; });
    var shareTokens = shareRows.map(function (r) { return [r.tvl, r.ageDays, r.chg, r.nchains, r.category, r.y, r.listed, r.slug]; });
    return {
      rows: rows,
      radar: {
        as_of: snapshot.as_of, floor: floor, fallbackAge: Math.round(fbAge),
        fit: { a: fit.a, b: fit.b, n: fit.n },
        rangeQ: { q25: q25, q75: q75, q10: q10, q90: q90 },
        loo: { m2: loo.m2, m1: loo.m1 },
        wfCov: { cov50: wf.cov50, cov80: wf.cov80, n: wf.n },
        evidence: AUDIT_EVIDENCE,
        shareLadder: SHARE_LADDER,
        fitTokens: fitTokens,
        shareFit: { beta: shareFit.beta, medY: shareFit.medY, stage: 3 },
        shareTokens: shareTokens,
        peers: peers,
        counts: {
          protocols: protocols.length, watchlist: snapshot.watchlist.length,
          board: rows.length,
          watchlistOnBoard: scored.filter(function (x) { return x.flags.indexOf('watchlist') >= 0; }).length,
          outsideWatchlist: scored.filter(function (x) { return x.flags.indexOf('watchlist') < 0; }).length,
          tokSet: tokSet,
          excluded: excluded, heldOut: heldRows.length
        },
        heldOut: heldRows,
        heldOutReason: HELD_OUT_REASON,
        rows: radarRows
      },
      stats: { board: rows.length, topImplied: scored.length ? scored[0].implied : 0, fallbackAge: Math.round(fbAge) }
    };
  }
  globalThis.RadarModel = { PARAMS: DEFAULTS, buildBoard: buildBoard, fmtUsd: fmtUsd, prodExcl: prodExcl, noToken: noToken, heldOut: heldOut, HELD_OUT_REASON: HELD_OUT_REASON, tokTable: tokTable, fitSizeCurve: fitSizeCurve, predictSize: predictSize, looStats: looStats, wfCov: wfCov, quantile: quantile, median: median, fitShare: fitShare, shareOf: shareOf, shareCV: shareCV, shareWF: shareWF, shareBoot: shareBoot };
})();
