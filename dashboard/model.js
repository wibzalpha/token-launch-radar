// dashboard/model.js — valuation + farm plans, one source of truth. Classic
// script: the page and main.ts load the SAME file, so the board shown and
// board.json always match. One global: globalThis.RadarModel. No network,
// no clock, no randomness. Every number comes from the snapshot. Implied
// value = "what a token would be worth if the record stayed as it is",
// whole US dollars. ln(implied) = a + b * ln(TVL/100M), fitted by OLS to
// the 128 tokens that trade. b < 1: the value grows slower than TVL. Range
// = central 50% of the leave-one-out residuals. Category, growth, years
// listed and chain count were tested; none lowered held-out error.
// "Records no token" = gecko_id AND symbol both null.
(function () {
  'use strict';

  var DEFAULTS = {
    cohortDate: '2025-05-20', // bulk-onboarding date: age kept, confidence lowered
    extremeMovePct: 50, // |change_7d| >= 50% counts as a data gap (Phase 6 A2)
    fallbackAgeOverride: null // sensitivity test only, never main.ts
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
  // Days since 1970-01-01, pure arithmetic, no Date.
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

  // Why a records-no-token protocol is excluded, or null.
  function productExcluded(p) {
    if (EXCLUDED_CATEGORIES[p.category]) return 'category';
    if (WORD_RE.test(p.name)) return 'word';
    for (var i = 0; i < EXCHANGE_PREFIXES.length; i++) {
      if (p.name.indexOf(EXCHANGE_PREFIXES[i]) === 0) return 'exchange';
    }
    if (VERSION_RE.test(p.name)) return 'version';
    return null;
  }

  // ---- Fitted size curve (Phase V2-A) ----
  function buildTokenTable(protocols, asOf) {
    var byToken = {};
    var keys = [];
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (recordsNoToken(p)) continue;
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
  // Tokened peers per category (context only).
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
  function walkForwardCoverage(tokens, q25, q75, q10, q90) {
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
  // Audit evidence (tools/v2-audit.mjs). The page recomputes M2/M1 live.
  var AUDIT_EVIDENCE = {
    loo: { M0: 4.913, M1: 5.070, M2: 3.399, M3: 3.741, M4: 3.880, M5: 3.847, M6: 3.895 },
    wf: { M0: 5.035, M1: 5.294, M2: 3.009, M3: 3.082, M4: 3.259, M5: 20.160, M6: 65.037 },
    wfTestable: 95, wfTrain: 47, wfTest: 48
  };

  // ---- Farm plan playbooks ----
  // Every figure NOT from the snapshot is labelled "(assumption)". No launch
  // date, token name or promise of a future token is written.
  function seedOf(slug) {
    var h = 0;
    for (var i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    return h;
  }
  // Display name: the snapshot calls the BNB chain "Binance".
  var CHAIN_DISPLAY = { 'Binance': 'Binance (BNB Chain)' };
  function showChain(c) { return CHAIN_DISPLAY[c] || c; }
  // Fee tiers, cheapest first (generic ordering; an assumption).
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
      if (sorted.length === 1) return { chain: best, why: 'its only listed chain, so there is no cheaper choice to make', byTier: false };
      return { chain: best, why: 'the cheapest-fee chain among its ' + sorted.length + ' listed chains per the fee-tier table (assumption)', byTier: true };
    }
    return { chain: sorted[0] || 'Ethereum', why: 'none of its chains is in the fee-tier table, so the first chain alphabetically is used (assumption)', byTier: false };
  }
  // Fee tier: A = first 10 of CHAIN_TIERS, B = next 10, C = the rest.
  var FEE_TIERS = { A: [0.01, 0.10], B: [0.10, 1.00], C: [1.00, 10.00] };
  function feeTierOf(chain) {
    var i = CHAIN_TIERS.indexOf(chain);
    if (i < 0) return { tier: 'C', lo: FEE_TIERS.C[0], hi: FEE_TIERS.C[1], known: false };
    if (i < 10) return { tier: 'A', lo: FEE_TIERS.A[0], hi: FEE_TIERS.A[1], known: true };
    if (i < 20) return { tier: 'B', lo: FEE_TIERS.B[0], hi: FEE_TIERS.B[1], known: true };
    return { tier: 'C', lo: FEE_TIERS.C[0], hi: FEE_TIERS.C[1], known: true };
  }
  function fmtFee(n) {
    if (n < 1) return '$' + n.toFixed(2);
    return '$' + (Math.round(n * 100) / 100);
  }
  // A5: transactions a reader really needs (assumption).
  var FEE_TX = {
    lend: { n: 5, parts: '1 approval, 1 deposit, 1 borrow, 1 repay, 1 withdrawal' },
    trade: { n: 5, parts: '2 approvals, 1 swap, 1 liquidity deposit, 1 exit' },
    vault: { n: 3, parts: '1 approval, 1 deposit, 1 withdrawal' },
    mint: { n: 3, parts: '1 approval, 1 mint, 1 redemption' },
    chain: { n: 4, parts: '1 approval, 1 bridge, 1 action, 1 bridge back' },
    pay: { n: 4, parts: '1 approval, 2 payments, 1 close' }
  };
  // Capital tier by board rank (assumption).
  function capitalTier(rank) {
    if (rank <= 20) return { range: '$500–$2,000', first: '$500' };
    if (rank <= 60) return { range: '$200–$500', first: '$200' };
    if (rank <= 120) return { range: '$100–$300', first: '$100' };
    return { range: '$50–$150', first: '$50' };
  }
  // One playbook per family: actions, checks, risks, mistakes.
  var PLAYBOOKS = {
    lend: ['lending', 30, 'weekly', 'borrow or repay',
      'the borrow rate, the health factor and the collateral value', 'deposit',
      'test deposit', 'clears', 'has cleared', 'this protocol has been audited or what its withdrawal terms are',
      [
        ['Supply a small test deposit of an accepted collateral asset (assumption: {first} to start) and confirm it shows in the position before adding more.', 'a deposit transaction and a collateral position'],
        ['Borrow a modest amount against the deposit, well below the liquidation line, and note the borrow rate and the health factor.', 'a borrow transaction and a loan position'],
        ['Repay part of the loan after a few days (assumption) to check the repay path works, then decide how much of the position to keep open.', 'a repay transaction']
      ],
      'smart-contract risk in the lending pool, liquidation if the collateral falls, and withdrawal limits if the pool turns illiquid',
      'borrowing to the maximum, ignoring the health factor, and depositing everything at once'],
    trade: ['trading', 60, 'twice a week', 'trade',
      'execution prices, fees and the liquidity depth', 'trade',
      'first trade', 'clears', 'has cleared', 'this protocol has been audited or how deep its markets are',
      [
        ['Make a small first trade (assumption: {first} to start) and confirm the execution price and the fee before trading more.', 'a swap transaction'],
        ['Provide liquidity to one pair you understand, starting small, and note the fee share and the impermanent-loss risk.', 'a liquidity deposit transaction and a pool position'],
        ['Leave the position open for at least a week (assumption) and compare what you earned against simply holding the assets.', 'no new transaction unless you add or remove liquidity']
      ],
      'smart-contract risk, impermanent loss on liquidity, liquidation on leveraged positions, and slippage on thin pairs',
      'providing liquidity to a pair you do not understand, trading the full size on the first try, and ignoring fees and slippage'],
    vault: ['vault or curator', 20, 'weekly', 'deposit or withdraw',
      'the position value, the curator and the strategy', 'deposit',
      'vault receipt', 'is confirmed', 'is confirmed', 'this protocol has been audited or what the curator may change',
      [
        ['Read what the vault or curator actually does with deposits, then deposit a small test amount (assumption: {first} to start).', 'a deposit transaction and a vault position'],
        ['Confirm the deposit receipt and the position value in the interface before adding more.', 'no new transaction, a read-only check'],
        ['Leave the deposit in place for at least two weeks (assumption) and track how the position value moves against the market.', 'no new transaction unless you withdraw']
      ],
      'smart-contract risk, curator or strategy risk if the manager changes course, and withdrawal delays or lockups',
      'depositing without reading what the vault does, assuming past results repeat, and ignoring the withdrawal terms'],
    mint: ['minting or holding', 20, 'weekly', 'mint or exit',
      'the peg or redemption terms and the position value', 'mint',
      'round trip', 'clears', 'has cleared', 'this protocol has been audited or how redemption is priced',
      [
        ['Use the protocol once with a small amount (assumption: {first} to start) and confirm the whole round trip works end to end.', 'a mint transaction and a minted position'],
        ['Hold the resulting position for at least a week (assumption) and check how it behaves when the market moves.', 'no new transaction while holding'],
        ['Test the exit path with a small amount before committing more, so you know the cost and the delay.', 'a redemption or exit transaction']
      ],
      'smart-contract risk, depeg if a pegged asset loses its peg, and redemption or exit limits',
      'minting the maximum at once, ignoring the peg and redemption terms, and assuming the peg always holds'],
    chain: ['network', 30, 'weekly', 'act on the network',
      'network activity, fees and the apps you use', 'transfer',
      'test transfer', 'arrives', 'has arrived', 'this network has been audited or what its finality delays are',
      [
        ['Bridge or move a small test amount (assumption: {first} to start) onto the network and confirm it arrives.', 'a bridge transaction and a balance on the new network'],
        ['Try one core action on the network, such as a swap or a deposit into an app built on it, and note the fee.', 'one transaction on the network'],
        ['Leave a small position active for at least two weeks (assumption) and track how the network and its apps behave.', 'no new transaction unless you act']
      ],
      'smart-contract and bridge risk, the chance that a young network’s apps fail, and bridge or exit delays',
      'bridging the full amount first, using an unofficial bridge address, and ignoring finality delays'],
    pay: ['payments', 20, 'weekly', 'pay',
      'channel balances, fees and payment success', 'payment',
      'first payment', 'settles', 'has settled', 'this protocol has been audited or what its channel terms are',
      [
        ['Open a small payment channel or make a small first payment (assumption: {first} to start) and confirm it settles end to end.', 'a payment or channel-open transaction'],
        ['Send a second small payment a few days later and compare the fee and the settlement time with the first.', 'a payment transaction'],
        ['Close or reduce the channel with a small amount first, so you know the cost and the delay of exiting.', 'a channel-close or settlement transaction']
      ],
      'smart-contract and channel risk, funds locked in a channel until it closes, and routing failures on small payments',
      'opening a channel with the full amount, ignoring channel capacity, and assuming every payment routes']
  };
  // Row: [label, mins, freq, tailVerb, watch, noneNoun, holdSubj, holdV1,
  // holdV2, unknownClause, actions, risks, mistakes].
  function playbook(fam) {
    var t = PLAYBOOKS[fam];
    return {
      label: t[0], mins: t[1], freq: t[2],
      tail: 'Checking costs no transaction unless you ' + t[3] + '.',
      watch: t[4],
      none: 'No ' + t[5] + ' yet.',
      hold: ['Keep the rest in your wallet until the ' + t[6] + ' ' + t[7] + '.',
        'Do not move the rest until the ' + t[6] + ' ' + t[8] + '.'],
      unknown: 'The snapshot does not say whether ' + t[9] + ', so neither is claimed here.',
      actions: t[10], risks: t[11], mistakes: t[12]
    };
  }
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
  // "Why now", from the snapshot only: the 7-day TVL change and the age.
  function whyNow(row, asOf) {
    var parts = [];
    if (row.chg === null) parts.push('the snapshot does not report a 7-day TVL change for this protocol');
    else if (row.chg > 0) parts.push('TVL rose ' + row.chg.toFixed(1) + '% over the last 7 days (snapshot figure)');
    else if (row.chg < 0) parts.push('TVL fell ' + Math.abs(row.chg).toFixed(1) + '% over the last 7 days (snapshot figure)');
    else parts.push('TVL was flat over the last 7 days (snapshot figure)');
    if (row.ageDays === null) parts.push('its listing date is unknown in the snapshot, so its age is not known');
    else parts.push('it has been tracked since ' + row.listed + ' (' + row.ageDays + ' days before the snapshot date of ' + asOf + ')' +
      (row.listed === '2025-05-20' ? ' — this date is a bulk-onboarding date for a cohort of protocols, so the age is low-confidence' : ''));
    return parts.join('; ') + '.';
  }
  // Two wordings of the same honest closing.
  var CLOSINGS = [
    'No launch date or points program is recorded in the snapshot, so none is claimed here.',
    'The snapshot records no launch date and no points program, so none is claimed here.'
  ];
  function farmSteps(row, asOf) {
    var fam = playbook(familyOf(row.category));
    var sc = startChain((row.chains || []).slice().sort());
    var cap = capitalTier(row.rank);
    var seed = seedOf(row.slug);
    var v = seed % 2; // deterministic wording variant, from the slug
    var setup = 20 + (seed % 3) * 10; // 20, 30 or 40 minutes
    var weeks = 4 + ((seed >>> 2) % 3) * 2; // 4, 6 or 8 weeks (>>> keeps the seed unsigned)
    var more = row.chains.length > 1 ? ', which also runs on ' + (row.chains.length - 1) + ' more chain' + (row.chains.length > 2 ? 's' : '') : '';
    var steps = [];
    // A2: when the fee tier chose the chain, note no per-chain TVL.
    var caveat = sc.byTier ? ' The snapshot lists chain names but no per-chain TVL: check liquidity depth and genuine activity on this chain before using it.' : '';
    steps.push('Start with ' + row.name + ' on ' + showChain(sc.chain) + more + ': ' + sc.why + '.' + caveat + ' Set aside about ' + setup + ' minutes for the first setup (assumption). ' + fam.none);
    steps.push('Assumed test capital: ' + cap.range + ' (assumption, not a fact from the data) for a protocol holding ' + fmtUsd(row.tvl) + ' in TVL (snapshot figure). ' + fam.hold[v]);
    // A5: the transaction count comes from the family table FEE_TX.
    var tx = FEE_TX[familyOf(row.category)];
    for (var a = 0; a < fam.actions.length; a++) {
      steps.push(fam.actions[a][0].replace('{first}', cap.first) + ' (Footprint: ' + fam.actions[a][1] + '.)');
    }
    var ft = feeTierOf(sc.chain);
    var feeLine = ft.known
      ? 'Fee budget (assumption): tier ' + ft.tier + ' on ' + showChain(sc.chain) + ', ' + fmtFee(ft.lo) + '–' + fmtFee(ft.hi) + ' per transaction, ' + tx.n + ' transactions (' + tx.parts + '), ' + fmtFee(ft.lo * tx.n) + '–' + fmtFee(ft.hi * tx.n) + ' total.'
      : 'Fee budget (assumption): the fee tier of ' + showChain(sc.chain) + ' is not in the table, so the highest tier is used, ' + fmtFee(ft.lo) + '–' + fmtFee(ft.hi) + ' per transaction, ' + tx.n + ' transactions (' + tx.parts + '), ' + fmtFee(ft.lo * tx.n) + '–' + fmtFee(ft.hi * tx.n) + ' total.';
    steps.push((v === 0 ? 'Check the position ' : 'Review the position ') + fam.freq + ': about ' + fam.mins +
      ' minutes per week for ' + weeks + ' weeks (assumption). Watch ' + fam.watch + '. ' +
      (row.chg === null ? 'The snapshot does not report a 7-day TVL change, so watch for any new movement.' :
        'The 7-day TVL change was ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% (snapshot figure), so look for a reversal or a continuation.') +
      ' ' + fam.tail + ' ' + feeLine);
    // Same-family plans shared step 7. Append a row-specific sizing sentence.
    var sizeNote = row.chg === null
      ? ' TVL ' + fmtUsd(row.tvl) + ', no 7-day change in the snapshot: keep the test position small (assumption).'
      : ' TVL ' + fmtUsd(row.tvl) + ', 7-day change ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% (snapshot figure): keep the test position small (assumption).';
    steps.push('Main risks for a ' + fam.label + ' protocol: ' + fam.risks + '. ' + fam.unknown + sizeNote);
    steps.push('Mistakes to avoid: ' + fam.mistakes + '. Why now: ' + whyNow(row, asOf) + ' ' + CLOSINGS[v]);
    return { steps: steps, effort: fam.mins + ' min/week × ' + weeks + ' weeks' };
  }

  // Held-out rule (D3): passes screen, at/above floor, NOT on watchlist → held out.
  var HELD_OUT_REASON = 'the sealed watchlist leaves this protocol out for a reason the snapshot does not show (likely a product of a protocol that has a token); held out of the ranking, not valued';
  function heldOut(p, floor, watchlist) {
    return recordsNoToken(p) && productExcluded(p) === null && p.tvl_usd >= floor && !watchlist[p.slug];
  }

  function buildBoard(snapshot, overrides) {
    var params = {};
    var k;
    for (k in DEFAULTS) params[k] = DEFAULTS[k];
    if (overrides) for (k in overrides) params[k] = overrides[k];

    var protocols = snapshot.protocols, asOf = parseDay(snapshot.as_of), floor = snapshot.floor_usd;
    var watchlist = {};
    for (var wi = 0; wi < snapshot.watchlist.length; wi++) watchlist[snapshot.watchlist[wi]] = 1;
    var tokens = buildTokenTable(protocols, asOf);
    var peers = buildPeers(tokens);

    // Board candidates: records no token, minus screened products; above-floor
    // non-watchlist rows are held out.
    var candidates = [], held = [], excluded = { category: 0, word: 0, exchange: 0, version: 0 };
    var screenedTokened = 0;
    for (var i = 0; i < protocols.length; i++) {
      var p = protocols[i];
      if (!recordsNoToken(p)) { screenedTokened++; continue; }
      var why = productExcluded(p);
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
    var fallbackAge = median(knownAges) || 365;
    if (params.fallbackAgeOverride !== null && params.fallbackAgeOverride !== undefined) fallbackAge = params.fallbackAgeOverride;

    // Fit the size curve once; the range comes from the leave-one-out residuals.
    var fit = fitSizeCurve(tokens);
    var loo = looStats(tokens);
    var resSorted = sortedNums(loo.residuals);
    var q25 = quantile(resSorted, 0.25), q75 = quantile(resSorted, 0.75);
    var q10 = quantile(resSorted, 0.10), q90 = quantile(resSorted, 0.90);
    var wfCov = walkForwardCoverage(tokens, q25, q75, q10, q90);
    var scored = [];
    for (var s = 0; s < candidates.length; s++) {
      var q = candidates[s];
      var reasons = [], flags = [];
      // The value is TVL through the size curve only.
      var pred = predictSize(fit, q.tvl_usd);
      var implied = Math.max(1, Math.round(pred));
      var low = Math.max(1, Math.round(pred * Math.exp(q25)));
      var high = Math.max(implied, Math.round(pred * Math.exp(q75)));
      var ratio = Math.round((implied / q.tvl_usd) * 10000) / 10000;
      var chg = (typeof q.change_7d === 'number') ? q.change_7d : null;
      if (chg === null) reasons.push('change-unknown');
      // A2: a 7-day move of at least 50% counts as a data gap.
      if (chg !== null && Math.abs(chg) >= params.extremeMovePct) reasons.push('extreme-7d-move');
      var listed = parseDay(q.listed_at);
      var ageDays, ageKnown = listed !== null && asOf !== null;
      if (ageKnown) ageDays = asOf - listed; else ageDays = null;
      if (!ageKnown) { reasons.push('age-unknown'); flags.push('age-unknown'); }
      if (q.listed_at === params.cohortDate) { reasons.push('age-low-confidence'); flags.push('age-low-confidence'); }
      if (watchlist[q.slug]) flags.push('watchlist');
      var conf = reasons.length === 0 ? 'high' : (reasons.length === 1 ? 'medium' : 'low');
      var chains = (q.chains || []).slice().sort();
      scored.push({
        slug: q.slug, name: q.name, category: q.category, tvl: q.tvl_usd, chg: chg,
        ageDays: ageKnown ? ageDays : null, listed: q.listed_at, chains: chains,
        implied: implied, low: low, high: high, conf: conf, reasons: reasons, flags: flags,
        ratio: ratio
      });
    }
    scored.sort(function (a, b) {
      if (b.implied !== a.implied) return b.implied - a.implied;
      if (b.tvl !== a.tvl) return b.tvl - a.tvl;
      return a.slug < b.slug ? -1 : (a.slug > b.slug ? 1 : 0);
    });
    var rows = [], radarRows = [];
    for (var r = 0; r < scored.length; r++) {
      var row = scored[r];
      row.rank = r + 1;
      // Farm steps need the rank, so they are generated here, after ranking.
      var plan = farmSteps(row, snapshot.as_of);
      row.steps = plan.steps;
      rows.push({ slug: row.slug, name: row.name, rank: row.rank, implied_value_usd: row.implied, farm_steps: row.steps });
      radarRows.push([row.slug, row.name, row.category, row.tvl, row.chg, row.ageDays, row.implied, row.low, row.high, row.conf, row.flags.join(','), row.ratio, row.reasons.join(','), row.steps, plan.effort, row.chains.length, row.chains.slice().sort()]);
    }
    var heldRows = [];
    for (var h = 0; h < held.length; h++) heldRows.push([held[h].slug, held[h].name, held[h].category, held[h].tvl_usd]);
    var fitTokens = tokens.map(function (t) { return [t.tvl, t.mcap, t.ageDays, t.slug]; });
    return {
      rows: rows,
      radar: {
        as_of: snapshot.as_of, floor: floor, fallbackAge: Math.round(fallbackAge),
        fit: { a: fit.a, b: fit.b, n: fit.n },
        rangeQ: { q25: q25, q75: q75, q10: q10, q90: q90 },
        loo: { m2: loo.m2, m1: loo.m1 },
        wfCov: { cov50: wfCov.cov50, cov80: wfCov.cov80, n: wfCov.n },
        evidence: AUDIT_EVIDENCE,
        fitTokens: fitTokens,
        peers: peers,
        counts: {
          protocols: protocols.length, watchlist: snapshot.watchlist.length,
          board: rows.length,
          watchlistOnBoard: scored.filter(function (x) { return x.flags.indexOf('watchlist') >= 0; }).length,
          outsideWatchlist: scored.filter(function (x) { return x.flags.indexOf('watchlist') < 0; }).length,
          screenedTokened: screenedTokened,
          excluded: excluded, heldOut: heldRows.length
        },
        heldOut: heldRows,
        heldOutReason: HELD_OUT_REASON,
        rows: radarRows
      },
      stats: { board: rows.length, topImplied: scored.length ? scored[0].implied : 0, fallbackAge: Math.round(fallbackAge) }
    };
  }

  globalThis.RadarModel = { PARAMS: DEFAULTS, buildBoard: buildBoard, fmtUsd: fmtUsd, FEE_TX: FEE_TX, productExcluded: productExcluded, recordsNoToken: recordsNoToken, familyOf: familyOf, heldOut: heldOut, HELD_OUT_REASON: HELD_OUT_REASON, buildTokenTable: buildTokenTable, fitSizeCurve: fitSizeCurve, predictSize: predictSize, looStats: looStats, walkForwardCoverage: walkForwardCoverage, quantile: quantile, median: median };
})();
