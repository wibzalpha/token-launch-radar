// dashboard/model.js — the valuation model, one source of truth.
//
// Classic script (no import/export): the page loads it with a plain <script> tag and
// main.ts loads the SAME file with await import(), so the board the page shows and the
// board.json main.ts writes always come from the same code. It assigns one global,
// globalThis.RadarModel. No network, no wall-clock time, no randomness, no dependencies.
// Every number it uses comes from the snapshot passed to buildBoard().
//
// What "implied value" means (RULES.txt): "what a token would be worth if the protocol's
// record stayed as it is" — the entry's own claim, in whole US dollars. It does not
// predict whether or when a token is issued. Formula (v1, see DESAIN-FASE-2.md):
//   implied = TVL x categoryMultiple x growthFactor x ageFactor x haircut
// categoryMultiple is the median mcap/TVL ratio of the category's tokened peers
// (one ratio per distinct token, winsorized, shrunk toward the global median when thin).
// "Records no token" means gecko_id AND symbol are both null in the snapshot.
(function () {
  'use strict';

  var DEFAULTS = {
    growthClampLo: -50, growthClampHi: 100, // change_7d clamped to this percent band
    growthHalfWidth: 200, // growthFactor = 1 + clampedChange / growthHalfWidth
    ageCapDays: 1095, ageBase: 0.8, ageSpan: 0.4, // ageFactor in [0.8, 1.2]
    cohortDate: '2025-05-20', // bulk-onboarding date: age kept, confidence lowered
    d3Haircut: 0.5, // above floor + records no token + not on the watchlist
    ratioWinsorLo: 0.001, ratioWinsorHi: 5.0, // per-token mcap/TVL ratios winsorized
    shrinkK: 5, // category weight w = n / (n + shrinkK), used only when n >= 3
    thinPeers: 5, // 3-4 distinct tokened peers: multiple is shrunk, flagged thin
    fallbackAgeOverride: null // set only by the sensitivity test, never by main.ts
  };

  var EXCLUDED_CATEGORIES = {
    'Bridge': 1, 'Canonical Bridge': 1, 'Liquid Staking': 1,
    'Liquid Restaking': 1, 'Restaked BTC': 1, 'CEX': 1
  };
  var EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
  var WORD_RE = /\b(wrapped|staked|staking)\b/i;
  var VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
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
  // Days since 1970-01-01 for a YYYY-MM-DD date, pure arithmetic (no Date object).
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
  function recordsNoToken(p) { return p.gecko_id === null && p.symbol === null; }

  // Why a records-no-token protocol is excluded from the board, or null.
  // Same rule as the watchlist minus the TVL floor and minus parentProtocol
  // (the snapshot carries no parent field, so that part cannot be checked).
  function productExcluded(p) {
    if (EXCLUDED_CATEGORIES[p.category]) return 'category';
    if (WORD_RE.test(p.name)) return 'word';
    for (var i = 0; i < EXCHANGE_PREFIXES.length; i++) {
      if (p.name.indexOf(EXCHANGE_PREFIXES[i]) === 0) return 'exchange';
    }
    if (VERSION_RE.test(p.name)) return 'version';
    return null;
  }

  // Benchmarks: one mcap/TVL ratio per DISTINCT token that trades (valid mcap only:
  // a number above zero; -1 and null count as missing). A token's mcap is the median
  // of its non-null mcap values across its rows; its TVL is its largest row's TVL.
  // Ratios are winsorized, then summarized per category and globally.
  function buildBenchmarks(protocols, params) {
    var byToken = {};
    var keys = [];
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (recordsNoToken(p)) continue;
      var key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
      var t = byToken[key];
      if (!t) { t = byToken[key] = { mcaps: [], maxTvl: 0, category: p.category }; keys.push(key); }
      if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
      if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.category = p.category; }
    }
    keys.sort();
    var perCat = {}, globalRatios = [];
    for (var k = 0; k < keys.length; k++) {
      var tok = byToken[keys[k]];
      if (!tok.mcaps.length || tok.maxTvl <= 0) continue;
      var ratio = clamp(median(tok.mcaps) / tok.maxTvl, params.ratioWinsorLo, params.ratioWinsorHi);
      globalRatios.push(ratio);
      var c = perCat[tok.category];
      if (!c) c = perCat[tok.category] = [];
      c.push(ratio);
    }
    var g = sortedNums(globalRatios);
    var out = { global: { n: g.length, median: median(g), p25: quantile(g, 0.25), p75: quantile(g, 0.75) }, byCategory: {} };
    var cats = Object.keys(perCat).sort();
    for (var ci = 0; ci < cats.length; ci++) {
      var rs = sortedNums(perCat[cats[ci]]);
      out.byCategory[cats[ci]] = { n: rs.length, median: median(rs), p25: quantile(rs, 0.25), p75: quantile(rs, 0.75) };
    }
    return out;
  }

  // Farm plan playbooks, one per family. Steps are recommendations built from the
  // protocol's own data (name, a chain it runs on, its TVL); they state no points
  // program, launch date or snapshot date, because the data carries none.
  function famSteps(family, p, chain, chainCount, tvlStr) {
    var n = p.name;
    var more = chainCount > 1 ? ' (it also runs on ' + (chainCount - 1) + ' more chain' + (chainCount > 2 ? 's' : '') + ')' : '';
    var base = {
      lend: [
        'Open ' + n + ' on ' + chain + more + ' and connect a wallet you control; set aside about 30 minutes for the first setup.',
        'Supply a small test deposit first, about $50 to $100 of an asset the market accepts, and confirm it shows up before adding more.',
        'Borrow a modest amount against the deposit, well below the liquidation line, and note the borrow rate and the health factor.',
        'Repay part of the loan after a few days to check the repay path works, then decide how much of the position to keep open.',
        'Check the position weekly: ' + n + ' holds ' + tvlStr + ' in TVL, so watch for rate or collateral changes before adding size.'
      ],
      trade: [
        'Open ' + n + ' on ' + chain + more + ' and connect a wallet you control; set aside about 30 minutes for the first setup.',
        'Make a small first trade, about $50 to $100, and confirm the execution price and the fee before trading more.',
        'Provide liquidity to one pair you understand, starting small, and note the fee share and any impermanent-loss risk.',
        'Leave the position open for at least a week and compare what you earned against simply holding the assets.',
        'Review the position weekly: ' + n + ' holds ' + tvlStr + ' in TVL, so check volume and depth before adding size.'
      ],
      vault: [
        'Open ' + n + ' on ' + chain + more + ' and connect a wallet you control; set aside about 30 minutes for the first setup.',
        'Read what the vault or curator actually does with deposits, then deposit a small test amount, about $50 to $100.',
        'Confirm the deposit receipt and the position value in the interface before adding more.',
        'Leave the deposit in place for at least two weeks and track how the position value moves against the market.',
        'Review monthly: ' + n + ' holds ' + tvlStr + ' in TVL, so check the curator and the strategy before adding size.'
      ],
      mint: [
        'Open ' + n + ' on ' + chain + more + ' and connect a wallet you control; set aside about 30 minutes for the first setup.',
        'Use the protocol once with a small amount, about $50 to $100, and confirm the whole round trip works end to end.',
        'Hold the resulting position for at least a week and check how it behaves when the market moves.',
        'Test the exit path with a small amount before committing more, so you know the cost and the delay.',
        'Review monthly: ' + n + ' holds ' + tvlStr + ' in TVL, so watch for changes in terms before adding size.'
      ],
      chain: [
        'Open ' + n + ' and connect a wallet you control; set aside about 30 minutes for the first setup.',
        'Bridge or move a small test amount, about $50 to $100, onto the network and confirm it arrives.',
        'Try one core action on the network, such as a swap or a deposit into an app built on it, and note the fee.',
        'Leave a small position active for at least two weeks and track how the network and its apps behave.',
        'Review monthly: ' + n + ' holds ' + tvlStr + ' in TVL, so watch activity and fees before adding size.'
      ]
    };
    return base[family] || base.mint;
  }
  var FAMILY = {
    'Lending': 'lend', 'CDP': 'lend', 'Collateral Markets': 'lend', 'Uncollateralized Lending': 'lend',
    'Dexs': 'trade', 'Derivatives': 'trade', 'Basis Trading': 'trade', 'Yield Aggregator': 'trade',
    'Yield': 'vault', 'Onchain Capital Allocator': 'vault', 'Risk Curators': 'vault',
    'Restaking': 'vault', 'Staking Pool': 'vault', 'Farm': 'vault', 'Indexes': 'vault',
    'Chain': 'chain'
  };
  function farmSteps(p, chain, chainCount) {
    return famSteps(FAMILY[p.category] || 'mint', p, chain, chainCount, fmtUsd(p.tvl_usd));
  }

  function buildBoard(snapshot, overrides) {
    var params = {};
    var k;
    for (k in DEFAULTS) params[k] = DEFAULTS[k];
    if (overrides) for (k in overrides) params[k] = overrides[k];

    var protocols = snapshot.protocols, asOf = parseDay(snapshot.as_of), floor = snapshot.floor_usd;
    var watchlist = {};
    for (var wi = 0; wi < snapshot.watchlist.length; wi++) watchlist[snapshot.watchlist[wi]] = 1;
    var bench = buildBenchmarks(protocols, params);

    // Board candidates: records no token, minus wrapped/staked/bridge/CEX/receipt products.
    var candidates = [], excluded = { category: 0, word: 0, exchange: 0, version: 0 };
    var screenedTokened = 0;
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (!recordsNoToken(p)) { screenedTokened++; continue; }
      var why = productExcluded(p);
      if (why) { excluded[why]++; continue; }
      candidates.push(p);
    }
    // Age fallback: median age of candidates whose listed_at is known.
    var knownAges = [];
    for (var j = 0; j < candidates.length; j++) {
      var d = parseDay(candidates[j].listed_at);
      if (d !== null && asOf !== null) knownAges.push(asOf - d);
    }
    var fallbackAge = median(knownAges);
    if (fallbackAge === null) fallbackAge = 365;
    if (params.fallbackAgeOverride !== null && params.fallbackAgeOverride !== undefined) fallbackAge = params.fallbackAgeOverride;

    var scored = [];
    for (var s = 0; s < candidates.length; s++) {
      var q = candidates[s];
      var cat = bench.byCategory[q.category];
      var reasons = [], flags = [];
      var multiple, lowM, highM, catFallback = false;
      if (cat && cat.n >= 3) {
        // A category median from 3+ distinct tokened peers is an estimate; below
        // 3 peers it is an anecdote (one token's ratio), so use the global median.
        var w = cat.n / (cat.n + params.shrinkK);
        multiple = w * cat.median + (1 - w) * bench.global.median;
        if (cat.n < params.thinPeers) { reasons.push('thin-peers:' + cat.n); }
        // The range keeps the RAW category quartiles on purpose: shrinking the
        // quartiles toward the global ones would widen every thin category's
        // range toward the 22x global spread, although shrinkage is meant to
        // make the estimate MORE precise, not less. The clamp below guarantees
        // low <= multiple <= high instead.
        lowM = cat.p25; highM = cat.p75;
      } else {
        multiple = bench.global.median; lowM = bench.global.p25; highM = bench.global.p75;
        catFallback = true; reasons.push('category-fallback');
      }
      // Invariant: the range must contain the point estimate. The shrunk multiple
      // can fall outside the raw category quartiles (e.g. a median below its own
      // p25 after shrinkage), so clamp the range to contain it.
      lowM = Math.min(lowM, multiple); highM = Math.max(highM, multiple);
      var chg = (typeof q.change_7d === 'number') ? q.change_7d : null;
      var clamped = chg === null ? null : clamp(chg, params.growthClampLo, params.growthClampHi);
      var growth = chg === null ? 1 : 1 + clamped / params.growthHalfWidth;
      if (chg === null) reasons.push('change-unknown');
      var listed = parseDay(q.listed_at);
      var ageDays, ageKnown = listed !== null && asOf !== null;
      if (ageKnown) ageDays = asOf - listed; else ageDays = fallbackAge;
      var ageF = params.ageBase + params.ageSpan * Math.min(ageDays, params.ageCapDays) / params.ageCapDays;
      if (!ageKnown) { reasons.push('age-unknown'); flags.push('age-unknown'); }
      if (q.listed_at === params.cohortDate) { reasons.push('age-low-confidence'); flags.push('age-low-confidence'); }
      var isD3 = q.tvl_usd >= floor && !watchlist[q.slug];
      var haircut = isD3 ? params.d3Haircut : 1;
      if (isD3) { reasons.push('likely-sub-product'); flags.push('likely-sub-product'); }
      if (watchlist[q.slug]) flags.push('watchlist');
      var base = q.tvl_usd * multiple * growth * ageF * haircut;
      var implied = Math.max(1, Math.round(base));
      var low = Math.max(1, Math.round(q.tvl_usd * lowM * growth * ageF * haircut));
      var high = Math.max(implied, Math.round(q.tvl_usd * highM * growth * ageF * haircut));
      var conf = reasons.length === 0 ? 'high' : (reasons.length === 1 ? 'medium' : 'low');
      var chains = (q.chains || []).slice().sort();
      var steps = farmSteps(q, chains[0] || 'Ethereum', chains.length);
      scored.push({
        slug: q.slug, name: q.name, category: q.category, tvl: q.tvl_usd, chg: chg,
        ageDays: ageKnown ? ageDays : null, ageKnown: ageKnown,
        implied: implied, low: low, high: high, conf: conf, reasons: reasons, flags: flags,
        multiple: multiple, lowM: lowM, highM: highM, growth: growth, ageF: ageF,
        haircut: haircut, peers: cat ? cat.n : 0, catFallback: catFallback,
        steps: steps
      });
    }
    // Rank is the model's claim: implied value descending, then TVL, then slug.
    scored.sort(function (a, b) {
      if (b.implied !== a.implied) return b.implied - a.implied;
      if (b.tvl !== a.tvl) return b.tvl - a.tvl;
      return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
    });
    var rows = [], radarRows = [];
    for (var r = 0; r < scored.length; r++) {
      var row = scored[r];
      row.rank = r + 1;
      rows.push({ slug: row.slug, name: row.name, rank: row.rank, implied_value_usd: row.implied, farm_steps: row.steps });
      radarRows.push([row.slug, row.name, row.category, row.tvl, row.chg, row.ageDays, row.implied, row.low, row.high, row.conf, row.flags.join(','), Math.round(row.multiple * 10000) / 10000, Math.round(row.growth * 1000) / 1000, Math.round(row.ageF * 1000) / 1000, row.haircut, row.peers, row.reasons.join(','), row.steps]);
    }
    var benchOut = {};
    var bcats = Object.keys(bench.byCategory).sort();
    for (var bi = 0; bi < bcats.length; bi++) {
      var b = bench.byCategory[bcats[bi]];
      benchOut[bcats[bi]] = [b.n, Math.round(b.median * 10000) / 10000, Math.round(b.p25 * 10000) / 10000, Math.round(b.p75 * 10000) / 10000];
    }
    return {
      rows: rows,
      radar: {
        as_of: snapshot.as_of, floor: floor, fallbackAge: Math.round(fallbackAge),
        globalMultiple: Math.round(bench.global.median * 10000) / 10000,
        globalP25: Math.round(bench.global.p25 * 10000) / 10000,
        globalP75: Math.round(bench.global.p75 * 10000) / 10000,
        globalPeers: bench.global.n,
        benchmarks: benchOut,
        counts: {
          protocols: protocols.length, watchlist: snapshot.watchlist.length,
          board: rows.length,
          watchlistOnBoard: scored.filter(function (x) { return x.flags.indexOf('watchlist') >= 0; }).length,
          outsideWatchlist: scored.filter(function (x) { return x.flags.indexOf('watchlist') < 0; }).length,
          screenedTokened: screenedTokened,
          excluded: excluded, d3: scored.filter(function (x) { return x.flags.indexOf('likely-sub-product') >= 0; }).length
        },
        rows: radarRows
      },
      stats: { board: rows.length, topImplied: scored.length ? scored[0].implied : 0, fallbackAge: Math.round(fallbackAge) }
    };
  }

  globalThis.RadarModel = { PARAMS: DEFAULTS, buildBoard: buildBoard, fmtUsd: fmtUsd, productExcluded: productExcluded, recordsNoToken: recordsNoToken };
})();
