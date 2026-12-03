// model.js: valuation + share. Same file for page and main.ts.
// Implied value = value if launches x share of comparables. Value if:
// ln(v) = a + b * ln(TVL/100M), OLS on the 128 tokens that trade; range =
// central 50% of the leave-one-out residuals of the value-if, times the
// share. Share: logistic on 442 protocols (years, ln TVL, 7-day growth).
(function () {
  'use strict';
  var DEFAULTS = {
    cohortDate: '2025-05-20',
    extremeMovePct: 50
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
  // Share model: logistic P(records a token) on the protocols the product
  // screen leaves in (IRLS, ridge 1.0, 25 fixed iterations).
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
    return { beta: beta, medY: medY, stage: stage };
  }
  function shareOf(fit, r) {
    var x = shareX(r, fit.stage, fit.medY), z = 0;
    for (var a = 0; a < x.length; a++) z += x[a] * fit.beta[a];
    return sigmoid(z);
  }
  // Share ladder: audit values (tools/v2b-share.mjs). Only this table's
  // Brier/sign numbers are carried from the audit; each row's share is live.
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
  // Farm plan v3, in this file so page and main.ts share one plan per row.
  // A plan is 8 steps: [action, fee cost, hands-on minutes, wait weeks].
  // No cost/time figure in the action text (they live in the table's
  // "Assumed cost" and "Assumed time" columns). A snapshot figure carries
  // an " S" tag; a step's cost is the fee-tier midpoint x its transactions.
  var PLAYBOOKS = {
    lend: ['lending', 30,
      [[2, 0, 'Deposit {first} accepted collateral; confirm it shows.'],
       [1, 0, 'Borrow modestly below the liquidation line; note rate and health factor.'],
       [1, 1, 'Repay part of the loan after a few days; confirm the repay path.']],
      'pool risk, liquidation on a collateral fall, withdrawal limits in an illiquid pool; never borrow to the maximum; avoid depositing everything at once',
      'rates, health factor, collateral'],
    trade: ['trading', 60,
      [[3, 0, 'Swap {first} once; confirm the price and the fee.'],
       [1, 0, 'Provide liquidity to one pair you understand; note the fee share.'],
       [0, 1, 'Hold; compare earnings with simply holding the assets.']],
      'pool risk, impermanent loss, liquidation on leverage, slippage on thin pairs; never start at full size; avoid pairs you do not understand',
      'prices, fees, liquidity depth'],
    vault: ['vault or curator', 20,
      [[2, 0, 'Read what the vault does with deposits, then deposit {first} as a test.'],
       [0, 0, 'Verify the receipt and the position value before adding more.'],
       [0, 2, 'Leave the deposit; track its value against the market.']],
      'pool risk, curator changing course, withdrawal delays or lockups; past results do not repeat; avoid depositing unread',
      'value, curator, strategy'],
    mint: ['minting or holding', 20,
      [[2, 0, 'Mint once with {first}; confirm the whole round trip works.'],
       [0, 2, 'Hold; check how it behaves when the market moves.'],
       [1, 0, 'Test the exit with a small amount before committing more.']],
      'pool risk, depeg if a pegged asset loses its peg, redemption or exit limits; never mint the maximum at once; avoid assuming the peg holds',
      'peg, redemption, value'],
    chain: ['network', 30,
      [[2, 0, 'Bridge a small test amount of {first} onto the network; confirm arrival.'],
       [1, 0, 'Try one core action on the network, such as a swap; note the fee.'],
       [0, 2, 'Leave a small position; track the network and its apps.']],
      'pool and bridge risk, a young network\u2019s apps failing, bridge or exit delays; never bridge the full amount first; avoid unofficial bridge addresses; mind finality delays',
      'activity, fees, apps, finality'],
    pay: ['payments', 20,
      [[2, 0, 'Open a small payment channel or make a first payment of {first}; confirm settlement.'],
       [1, 0, 'Send a second small payment days later; compare fee and settlement time.'],
       [1, 0, 'Close or reduce the channel with a small amount; learn the exit cost and delay.']],
      'pool and channel risk, funds locked until the channel closes, routing failures on small payments; never open with the full amount; avoid assuming every payment routes; keep some capacity spare',
      'balances, fees, capacity, success']
  };
  var FAMILY = {
    'Lending': 'lend', 'CDP': 'lend', 'Collateral Markets': 'lend', 'Uncollateralized Lending': 'lend',
    'Dexs': 'trade', 'Derivatives': 'trade', 'Basis Trading': 'trade', 'Yield Aggregator': 'trade',
    'Leveraged Farming': 'trade', 'Prediction Market': 'trade',
    'Yield': 'vault', 'Onchain Capital Allocator': 'vault', 'Risk Curators': 'vault',
    'Restaking': 'vault', 'Staking Pool': 'vault', 'Farm': 'vault', 'Indexes': 'vault',
    'Liquidity Manager': 'vault',
    'RWA': 'mint', 'Stablecoin Wrapper': 'mint', 'CeDeFi': 'mint',
    'Insurance': 'mint', 'Governance Incentives': 'mint', 'Interest Rate Derivatives': 'mint',
    'Anchor BTC': 'mint', 'Decentralized BTC': 'mint', 'Dual-Token Stablecoin': 'mint',
    'Crypto Card Issuer': 'pay', 'Payments': 'pay',
    'Chain': 'chain'
  };
  function familyOf(category) { return FAMILY[category] || 'mint'; }
  var CHAIN_DISPLAY = { 'Binance': 'Binance (BNB Chain)' };
  var CHAIN_TIERS = ['Arbitrum', 'Optimism', 'Base', 'Polygon', 'Linea', 'Blast',
    'Unichain', 'zkSync Era', 'Scroll', 'Sonic', 'Berachain', 'Solana', 'Sui', 'Aptos',
    'Avalanche', 'Binance', 'Cronos', 'Celo', 'Gnosis', 'Monad', 'Hyperliquid L1',
    'Plasma', 'Robinhood Chain', 'Plume Mainnet', 'Flare', 'Bitcoin', 'Ethereum'];
  function startChain(chains) {
    var sorted = (chains || []).slice().sort();
    var best = null, bestTier = 1e9;
    for (var i = 0; i < sorted.length; i++) {
      var t = CHAIN_TIERS.indexOf(sorted[i]);
      if (t >= 0 && t < bestTier) { bestTier = t; best = sorted[i]; }
    }
    if (best) {
      if (sorted.length === 1) return { chain: best, why: 'its only listed chain', byTier: false };
      return { chain: best, why: 'cheapest-fee chain of its listed chains', byTier: true };
    }
    return { chain: sorted[0] || 'Ethereum', why: 'no listed chain is in the fee-tier table, so the first alphabetically is used', byTier: false };
  }
  // Fee tier: A = first 10 chains, B = next 10, C = the rest (assumption).
  function feeTierOf(chain) {
    var i = CHAIN_TIERS.indexOf(chain);
    var t = i < 0 ? 'C' : i < 10 ? 'A' : i < 20 ? 'B' : 'C';
    var r = t === 'A' ? [0.01, 0.10] : t === 'B' ? [0.10, 1.00] : [1.00, 10.00];
    return { tier: t, lo: r[0], hi: r[1], mid: (r[0] + r[1]) / 2, known: i >= 0 };
  }
  // Plan TVL to two decimals ($1.63B) so close TVLs read differently.
  function fmtPlanUsd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    return fmtUsd(n);
  }
  function capitalTier(rank) {
    if (rank <= 20) return { range: '$500–$2,000', first: '$500' };
    if (rank <= 60) return { range: '$200–$500', first: '$200' };
    if (rank <= 120) return { range: '$100–$300', first: '$100' };
    return { range: '$50–$150', first: '$50' };
  }
  function whyNow(row, asOf) {
    var chg = row.chg === null ? 'no 7-day TVL change in the snapshot' :
      'TVL ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% S in 7 days';
    var age = row.ageDays === null ? 'listing date unknown, so age is not known' :
      'tracked since ' + row.listed + ' (' + row.ageDays + 'd S)' +
      (row.listed === '2025-05-20' ? ' — this date is a bulk-onboarding date for a cohort of protocols, so the age is low-confidence' : '');
    return chg + '; ' + age + '.';
  }
  // One no-claim sentence per plan (launch date, points program, audit).
  var NO_CLAIM = 'The snapshot records no launch date, points program or audit, so none is claimed here.';
  // p5: 5th percentile of the board rows' 7-day changes (buildBoard).
  function farmSteps(row, asOf, p5) {
    var fam = PLAYBOOKS[familyOf(row.category)];
    var sc = startChain((row.chains || []).slice().sort());
    var cap = capitalTier(row.rank);
    var ft = feeTierOf(sc.chain);
    var r = row.rank;
    var setup = 20 + (r % 3) * 10;
    var weeks = 4 + (Math.floor(r / 3) % 3) * 2;
    var exitTvl = Math.round(row.tvl * 0.8);
    var steps = [], plan = [];
    function add(action, tx, mins, wait) {
      var cost = Math.round(ft.mid * tx * 100) / 100;
      steps.push(action);
      plan.push([action, cost, mins, wait]);
    }
    var caveat = sc.byTier ? ' First check liquidity on this chain: the snapshot lists chains, not per-chain TVL.' : '';
    add('Start with ' + row.name + ' on ' + (CHAIN_DISPLAY[sc.chain] || sc.chain) + ': ' + sc.why + '.' + caveat, 0, setup, 0);
    add('Set aside ' + cap.range + ' test capital for a ' + fmtPlanUsd(row.tvl) + ' S TVL protocol. Keep the rest in your wallet until the first step clears.', 0, 5, 0);
    for (var a = 0; a < 3; a++) {
      var act = fam[2][a];
      add(act[2].replace('{first}', cap.first), act[0], a === 0 ? 15 : 10, act[1]);
    }
    var chg = row.chg === null ? 'No 7-day TVL change in the snapshot, so watch for any new movement.' :
      '7-day change ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% S: look for a reversal or a continuation.';
    add('Check the position weekly: watch ' + fam[4] + '. ' + chg + ' Checking costs no transaction.', 0, fam[1] * weeks, weeks);
    add('Exit if TVL falls below ' + fmtPlanUsd(exitTvl) + ' S or the 7-day change drops below ' + p5.toFixed(1) + '% S (5th percentile of the board). Main risks for a ' + fam[0] + ' protocol: ' + fam[3] + '.', 1, 10, 0);
    add('Why now: ' + whyNow(row, asOf) + ' ' + NO_CLAIM, 0, 10, 0);
    var feeTotal = 0, minsTotal = 0;
    for (var i = 0; i < plan.length; i++) { feeTotal += plan[i][1]; minsTotal += plan[i][2]; }
    feeTotal = Math.round(feeTotal * 100) / 100;
    return { steps: steps, plan: plan, effort: minsTotal + ' min hands-on',
      meta: [sc.chain, ft.tier, ft.lo, ft.hi, cap.range, weeks, exitTvl, feeTotal, minsTotal] };
  }
  // Scenario defaults (assumptions) and options. Verdict rule, set before
  // seeing results: FARM if net/hour >= $10/h (value of time), MARGINAL
  // if net > $0, SKIP if net <= $0. The drop is a what-if: it applies
  // only if a token launches; the radar does not predict whether or when.
  var SCENARIO = { ticket: 500, drop: 0.10, tbill: 0.04, weeks: 8, valueOfTime: 10,
    tickets: [200, 500, 2000], drops: [0.05, 0.10, 0.20], tbills: [0.02, 0.04, 0.06], horizons: [4, 8, 12] };
  function netEconomics(row, sc) {
    var valueIf = row[18], tvl = row[3], ticket = sc.ticket;
    var fees = 0, mins = 0;
    for (var i = 0; i < row[23].length; i++) { fees += row[23][i][1]; mins += row[23][i][2]; }
    fees = Math.round(fees * 100) / 100;
    var hours = mins / 60;
    var drop = valueIf * sc.drop * ticket / (tvl + ticket);
    var forgone = ticket * sc.tbill * sc.weeks / 52;
    var net = drop - fees - forgone;
    var netPerHour = hours > 0 ? net / hours : net;
    var vot = sc.valueOfTime === undefined ? SCENARIO.valueOfTime : sc.valueOfTime;
    var verdict = netPerHour >= vot ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
    var breakeven = fees * (tvl + ticket) / (valueIf * ticket);
    return { drop: drop, fees: fees, forgone: forgone, net: net, hours: hours,
      netPerHour: netPerHour, verdict: verdict, breakeven: breakeven };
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
    // 5th percentile of the board rows' 7-day changes (exit rule, 2nd leg).
    var chgVals = scored.map(function (x) { return x.chg; }).filter(function (v) { return v !== null; }).sort(function (a, b) { return a - b; });
    var p5Change = quantile(chgVals, 0.05);
    var bootRows = scored.map(function (row) { return { tvl: row.tvl, ageDays: (row.ageDays !== null && row.listed !== params.cohortDate) ? row.ageDays : null, chg: row.chg, nchains: row.chains.length, category: row.category }; });
    // Bootstrap at build time (tools/share-boot.mjs via params.bootFn).
    var boot = params.bootFn ? params.bootFn(shareRows, bootRows) : scored.map(function (row) { return [row.share, row.share]; });
    var rows = [], radarRows = [];
    for (var r = 0; r < scored.length; r++) {
      var row = scored[r];
      row.rank = r + 1;
      var plan = params.stepsFn(row, snapshot.as_of, p5Change);
      row.steps = plan.steps;
      rows.push({ slug: row.slug, name: row.name, rank: row.rank, implied_value_usd: row.implied, farm_steps: row.steps });
      radarRows.push([row.slug, row.name, row.category, row.tvl, row.chg, row.ageDays, row.implied, row.low, row.high, row.data, row.flags.join(','), row.ratio, row.reasons.join(','), row.steps, plan.effort, row.chains.length, row.chains.slice().sort(), row.share, row.valueIf, row.vLow, row.vHigh, Math.round(boot[r][0] * 10000) / 10000, Math.round(boot[r][1] * 10000) / 10000, plan.plan, plan.meta]);
    }
    var heldRows = [];
    for (var h = 0; h < held.length; h++) heldRows.push([held[h].slug, held[h].name, held[h].category, held[h].tvl_usd]);
    // Protocols that already record a token (416), for the Token trades tab:
    // [name, category, TVL, valid mcap or null]; mcap valid only if > 0.
    var tokened = [];
    for (var t = 0; t < protocols.length; t++) {
      var tp = protocols[t];
      if (noToken(tp)) continue;
      tokened.push([tp.name, tp.category, tp.tvl_usd, (typeof tp.mcap_usd === 'number' && tp.mcap_usd > 0) ? Math.round(tp.mcap_usd) : null]);
    }
    tokened.sort(function (a, b) { return b[2] - a[2] || (a[0] < b[0] ? -1 : 1); });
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
        tokened: tokened,
        p5Change: p5Change,
        rows: radarRows
      },
      stats: { board: rows.length, topImplied: scored.length ? scored[0].implied : 0, fallbackAge: Math.round(fbAge) }
    };
  }
  globalThis.RadarModel = { PARAMS: DEFAULTS, buildBoard, fmtUsd, prodExcl, noToken, heldOut, HELD_OUT_REASON, tokTable, fitSizeCurve, predictSize, looStats, wfCov, quantile, median, fitShare, shareOf, farmSteps, familyOf, startChain, feeTierOf, capitalTier, SCENARIO, netEconomics };
})();
