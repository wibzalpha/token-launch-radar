// dashboard/model.js — the valuation model, one source of truth. Classic script
// (no import/export): the page loads it with a plain <script> tag and main.ts loads
// the SAME file with await import(), so the board the page shows and board.json
// always come from the same code. One global: globalThis.RadarModel. No network,
// no clock, no randomness. Every number comes from the snapshot passed to
// buildBoard().
// Implied value = "what a token would be worth if the protocol's record stayed
// as it is" — the entry's own hypothetical claim, whole US dollars. It does not
// predict whether or when a token is issued.
//   implied = TVL x categoryMultiple x growthFactor x ageFactor
// categoryMultiple = median mcap/TVL of the category's tokened peers (one ratio
// per distinct token, winsorized, shrunk toward the global median when thin).
// "Records no token" = gecko_id AND symbol both null.
(function () {
  'use strict';

  var DEFAULTS = {
    growthClampLo: -50, growthClampHi: 100, // change_7d clamp band, percent
    growthHalfWidth: 200, // growthFactor = 1 + clampedChange / 200
    ageCapDays: 1095, ageBase: 0.8, ageSpan: 0.4, // ageFactor in [0.8, 1.2]
    cohortDate: '2025-05-20', // bulk-onboarding date: age kept, confidence lowered
    ratioWinsorLo: 0.001, ratioWinsorHi: 5.0, // per-token ratios winsorized
    shrinkK: 5, // category weight w = n / (n + 5), only when n >= 3
    thinPeers: 5, // 3-4 tokened peers: multiple shrunk, flagged thin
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
  // Days since 1970-01-01 for a YYYY-MM-DD date, pure arithmetic, no Date.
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

  // Why a records-no-token protocol is excluded from the board, or null:
  // the watchlist rule minus the TVL floor and minus parentProtocol (no parent
  // field in the snapshot, so that part cannot be checked).
  function productExcluded(p) {
    if (EXCLUDED_CATEGORIES[p.category]) return 'category';
    if (WORD_RE.test(p.name)) return 'word';
    for (var i = 0; i < EXCHANGE_PREFIXES.length; i++) {
      if (p.name.indexOf(EXCHANGE_PREFIXES[i]) === 0) return 'exchange';
    }
    if (VERSION_RE.test(p.name)) return 'version';
    return null;
  }

  // Benchmarks: one mcap/TVL ratio per DISTINCT token that trades (valid mcap
  // only: > 0; -1 and null are missing). mcap = median across its rows; TVL =
  // its largest row's TVL. Ratios winsorized, then summarized per category.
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
      if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.category = p.category; t.name = p.name; }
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
    // Comparable tokened peers per category (context only, never fed to the valuation).
    var peerList = [];
    for (var k2 = 0; k2 < keys.length; k2++) {
      var tk = byToken[keys[k2]];
      if (!tk.mcaps.length || tk.maxTvl <= 0) continue;
      peerList.push({ cat: tk.category, name: tk.name, mcap: median(tk.mcaps) });
    }
    peerList.sort(function (a, b) { return b.mcap - a.mcap; });
    var peers = {};
    for (var p2 = 0; p2 < peerList.length; p2++) {
      var pl = peerList[p2];
      if (!peers[pl.cat]) peers[pl.cat] = [];
      if (peers[pl.cat].length < 5) peers[pl.cat].push([pl.name, Math.round(pl.mcap)]);
    }
    var out = { global: { n: g.length, median: median(g), p25: quantile(g, 0.25), p75: quantile(g, 0.75) }, byCategory: {}, peers: peers };
    var cats = Object.keys(perCat).sort();
    for (var ci = 0; ci < cats.length; ci++) {
      var rs = sortedNums(perCat[cats[ci]]);
      out.byCategory[cats[ci]] = { n: rs.length, median: median(rs), p25: quantile(rs, 0.25), p75: quantile(rs, 0.75) };
    }
    return out;
  }

  // ---- Farm plan playbooks ----
  // Every figure NOT from the snapshot is labelled "(assumption)". Snapshot figures
  // used: name, category, chains, tvl_usd, change_7d, listed_at, as_of. No points
  // program, launch date, token name or promise of a future token is ever written.
  // Each plan has 8 steps: start chain, capital tier, three actions, monitoring,
  // risks, mistakes + why now. Wording variants come from a deterministic seed of
  // the slug. Steps 1, 2, 6 and 7 each carry a figure from the row itself, so
  // neighbours differ in at least four steps.
  function seedOf(slug) {
    var h = 0;
    for (var i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    return h;
  }
  // Display name: the snapshot calls the BNB chain "Binance", which reads like the exchange.
  var CHAIN_DISPLAY = { 'Binance': 'Binance (BNB Chain)' };
  function showChain(c) { return CHAIN_DISPLAY[c] || c; }
  // Fee-tier table, cheapest first: generic ordering by typical transaction fee
  // (low-fee chains first, Ethereum last); an assumption, not a measurement.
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
  // Fee tier: A = first 10 of CHAIN_TIERS, B = next 10, C = the rest. A chain
  // outside the table gets tier C; the plan says the tier is unknown.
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
  // A5: transactions a reader really needs (assumption): a token approval before
  // a deposit, supply or swap; the action itself; and one exit per position opened.
  // Where the exit is already one of the plan's actions, it is counted once.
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
  // One playbook per family: three actions in order (each with its on-chain
  // footprint), how often to check, what to watch, the main risks and mistakes.
  var PLAYBOOKS = {
    lend: {
      label: 'lending', mins: 30, freq: 'weekly',
      tail: 'Checking costs no transaction unless you borrow or repay.',
      watch: 'the borrow rate, the health factor and the collateral value',
      none: 'No deposit yet.',
      hold: ['Keep the rest in your wallet until the test deposit clears.', 'Do not move the rest until the test deposit has cleared.'],
      unknown: 'The snapshot does not say whether this protocol has been audited or what its withdrawal terms are, so neither is claimed here.',
      actions: [
        ['Supply a small test deposit of an accepted collateral asset (assumption: {first} to start) and confirm it shows in the position before adding more.', 'a deposit transaction and a collateral position'],
        ['Borrow a modest amount against the deposit, well below the liquidation line, and note the borrow rate and the health factor.', 'a borrow transaction and a loan position'],
        ['Repay part of the loan after a few days (assumption) to check the repay path works, then decide how much of the position to keep open.', 'a repay transaction']
      ],
      risks: 'smart-contract risk in the lending pool, liquidation if the collateral falls, and withdrawal limits if the pool turns illiquid',
      mistakes: 'borrowing to the maximum, ignoring the health factor, and depositing everything at once'
    },
    trade: {
      label: 'trading', mins: 60, freq: 'twice a week',
      tail: 'Checking costs no transaction unless you trade.',
      watch: 'execution prices, fees and the liquidity depth',
      none: 'No trade yet.',
      hold: ['Keep the rest in your wallet until the first trade clears.', 'Do not move the rest until the first trade has cleared.'],
      unknown: 'The snapshot does not say whether this protocol has been audited or how deep its markets are, so neither is claimed here.',
      actions: [
        ['Make a small first trade (assumption: {first} to start) and confirm the execution price and the fee before trading more.', 'a swap transaction'],
        ['Provide liquidity to one pair you understand, starting small, and note the fee share and the impermanent-loss risk.', 'a liquidity deposit transaction and a pool position'],
        ['Leave the position open for at least a week (assumption) and compare what you earned against simply holding the assets.', 'no new transaction unless you add or remove liquidity']
      ],
      risks: 'smart-contract risk, impermanent loss on liquidity, liquidation on leveraged positions, and slippage on thin pairs',
      mistakes: 'providing liquidity to a pair you do not understand, trading the full size on the first try, and ignoring fees and slippage'
    },
    vault: {
      label: 'vault or curator', mins: 20, freq: 'weekly',
      tail: 'Checking costs no transaction unless you deposit or withdraw.',
      watch: 'the position value, the curator and the strategy',
      none: 'No deposit yet.',
      hold: ['Keep the rest in your wallet until the vault receipt is confirmed.', 'Do not move the rest until the vault receipt is confirmed.'],
      unknown: 'The snapshot does not say whether this protocol has been audited or what the curator may change, so neither is claimed here.',
      actions: [
        ['Read what the vault or curator actually does with deposits, then deposit a small test amount (assumption: {first} to start).', 'a deposit transaction and a vault position'],
        ['Confirm the deposit receipt and the position value in the interface before adding more.', 'no new transaction, a read-only check'],
        ['Leave the deposit in place for at least two weeks (assumption) and track how the position value moves against the market.', 'no new transaction unless you withdraw']
      ],
      risks: 'smart-contract risk, curator or strategy risk if the manager changes course, and withdrawal delays or lockups',
      mistakes: 'depositing without reading what the vault does, assuming past results repeat, and ignoring the withdrawal terms'
    },
    mint: {
      label: 'minting or holding', mins: 20, freq: 'weekly',
      tail: 'Checking costs no transaction unless you mint or exit.',
      watch: 'the peg or redemption terms and the position value',
      none: 'No mint yet.',
      hold: ['Keep the rest in your wallet until the round trip clears.', 'Do not move the rest until the round trip has cleared.'],
      unknown: 'The snapshot does not say whether this protocol has been audited or how redemption is priced, so neither is claimed here.',
      actions: [
        ['Use the protocol once with a small amount (assumption: {first} to start) and confirm the whole round trip works end to end.', 'a mint transaction and a minted position'],
        ['Hold the resulting position for at least a week (assumption) and check how it behaves when the market moves.', 'no new transaction while holding'],
        ['Test the exit path with a small amount before committing more, so you know the cost and the delay.', 'a redemption or exit transaction']
      ],
      risks: 'smart-contract risk, depeg if a pegged asset loses its peg, and redemption or exit limits',
      mistakes: 'minting the maximum at once, ignoring the peg and redemption terms, and assuming the peg always holds'
    },
    chain: {
      label: 'network', mins: 30, freq: 'weekly',
      tail: 'Checking costs no transaction unless you act on the network.',
      watch: 'network activity, fees and the apps you use',
      none: 'No transfer yet.',
      hold: ['Keep the rest in your wallet until the test transfer arrives.', 'Do not move the rest until the test transfer has arrived.'],
      unknown: 'The snapshot does not say whether this network has been audited or what its finality delays are, so neither is claimed here.',
      actions: [
        ['Bridge or move a small test amount (assumption: {first} to start) onto the network and confirm it arrives.', 'a bridge transaction and a balance on the new network'],
        ['Try one core action on the network, such as a swap or a deposit into an app built on it, and note the fee.', 'one transaction on the network'],
        ['Leave a small position active for at least two weeks (assumption) and track how the network and its apps behave.', 'no new transaction unless you act']
      ],
      risks: 'smart-contract and bridge risk, the chance that a young network\u2019s apps fail, and bridge or exit delays',
      mistakes: 'bridging the full amount first, using an unofficial bridge address, and ignoring finality delays'
    },
    pay: {
      label: 'payments', mins: 20, freq: 'weekly',
      tail: 'Checking costs no transaction unless you pay.',
      watch: 'channel balances, fees and payment success',
      none: 'No payment yet.',
      hold: ['Keep the rest in your wallet until the first payment settles.', 'Do not move the rest until the first payment has settled.'],
      unknown: 'The snapshot does not say whether this protocol has been audited or what its channel terms are, so neither is claimed here.',
      actions: [
        ['Open a small payment channel or make a small first payment (assumption: {first} to start) and confirm it settles end to end.', 'a payment or channel-open transaction'],
        ['Send a second small payment a few days later and compare the fee and the settlement time with the first.', 'a payment transaction'],
        ['Close or reduce the channel with a small amount first, so you know the cost and the delay of exiting.', 'a channel-close or settlement transaction']
      ],
      risks: 'smart-contract and channel risk, funds locked in a channel until it closes, and routing failures on small payments',
      mistakes: 'opening a channel with the full amount, ignoring channel capacity, and assuming every payment routes'
    }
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
  // Two wordings of the same honest closing, so it is not identical boilerplate.
  var CLOSINGS = [
    'No launch date or points program is recorded in the snapshot, so none is claimed here.',
    'The snapshot records no launch date and no points program, so none is claimed here.'
  ];
  function farmSteps(row, asOf) {
    var fam = PLAYBOOKS[familyOf(row.category)];
    var sc = startChain((row.chains || []).slice().sort());
    var cap = capitalTier(row.rank);
    var seed = seedOf(row.slug);
    var v = seed % 2; // deterministic wording variant, from the slug
    var setup = 20 + (seed % 3) * 10; // 20, 30 or 40 minutes
    var weeks = 4 + ((seed >>> 2) % 3) * 2; // 4, 6 or 8 weeks (>>> keeps the seed unsigned)
    var more = row.chains.length > 1 ? ', which also runs on ' + (row.chains.length - 1) + ' more chain' + (row.chains.length > 2 ? 's' : '') : '';
    var steps = [];
    // A2: when the fee tier chose the chain, say the snapshot has no per-chain
    // TVL, so the reader must check liquidity depth and genuine activity.
    var caveat = sc.byTier ? ' The snapshot lists chain names but no per-chain TVL: check liquidity depth and genuine activity on this chain before using it.' : '';
    steps.push('Start with ' + row.name + ' on ' + showChain(sc.chain) + more + ': ' + sc.why + '.' + caveat + ' Set aside about ' + setup + ' minutes for the first setup (assumption). ' + fam.none);
    steps.push('Assumed test capital: ' + cap.range + ' (assumption, not a fact from the data) for a protocol holding ' + fmtUsd(row.tvl) + ' in TVL (snapshot figure). ' + fam.hold[v]);
    // A5: the transaction count comes from the family table FEE_TX (approvals
    // + actions + one exit per position opened), not from the footprint lines.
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
    // Weakness 3: same-family plans shared step 7 word for word. Append a
    // row-specific sizing sentence from the row's own TVL and 7-day change.
    var sizeNote = row.chg === null
      ? ' TVL ' + fmtUsd(row.tvl) + ', no 7-day change in the snapshot: keep the test position small (assumption).'
      : ' TVL ' + fmtUsd(row.tvl) + ', 7-day change ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% (snapshot figure): keep the test position small (assumption).';
    steps.push('Main risks for a ' + fam.label + ' protocol: ' + fam.risks + '. ' + fam.unknown + sizeNote);
    steps.push('Mistakes to avoid: ' + fam.mistakes + '. Why now: ' + whyNow(row, asOf) + ' ' + CLOSINGS[v]);
    return { steps: steps, effort: fam.mins + ' min/week × ' + weeks + ' weeks' };
  }

  // Held-out rule (D3 revised): a candidate that passes the product screen, is at
  // or above the TVL floor and NOT on the sealed watchlist is held out, not valued.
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
    var bench = buildBenchmarks(protocols, params);

    // Board candidates: records no token, minus wrapped/staked/bridge/CEX/receipt
    // products. Then the held-out split: above-floor candidates not on the sealed
    // watchlist are held out entirely, not valued.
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
        // A category median from 3+ tokened peers is an estimate; below 3 it is
        // an anecdote, so use the global median.
        var w = cat.n / (cat.n + params.shrinkK);
        multiple = w * cat.median + (1 - w) * bench.global.median;
        if (cat.n < params.thinPeers) { reasons.push('thin-peers:' + cat.n); }
        // The range keeps the RAW category quartiles on purpose: shrinking them
        // toward the global ones would widen every thin category's range toward
        // the 22x global spread. The clamp guarantees low <= multiple <= high.
        lowM = cat.p25; highM = cat.p75;
      } else {
        multiple = bench.global.median; lowM = bench.global.p25; highM = bench.global.p75;
        catFallback = true; reasons.push('category-fallback');
      }
      // Invariant: the range must contain the point estimate, so clamp it.
      lowM = Math.min(lowM, multiple); highM = Math.max(highM, multiple);
      var chg = (typeof q.change_7d === 'number') ? q.change_7d : null;
      var clamped = chg === null ? null : clamp(chg, params.growthClampLo, params.growthClampHi);
      var growth = chg === null ? 1 : 1 + clamped / params.growthHalfWidth;
      if (chg === null) reasons.push('change-unknown');
      // A2: a 7-day move of at least 50% counts as a data gap.
      if (chg !== null && Math.abs(chg) >= params.extremeMovePct) reasons.push('extreme-7d-move');
      var listed = parseDay(q.listed_at);
      var ageDays, ageKnown = listed !== null && asOf !== null;
      if (ageKnown) ageDays = asOf - listed; else ageDays = fallbackAge;
      var ageF = params.ageBase + params.ageSpan * Math.min(ageDays, params.ageCapDays) / params.ageCapDays;
      if (!ageKnown) { reasons.push('age-unknown'); flags.push('age-unknown'); }
      if (q.listed_at === params.cohortDate) { reasons.push('age-low-confidence'); flags.push('age-low-confidence'); }
      if (watchlist[q.slug]) flags.push('watchlist');
      var base = q.tvl_usd * multiple * growth * ageF;
      var implied = Math.max(1, Math.round(base));
      var low = Math.max(1, Math.round(q.tvl_usd * lowM * growth * ageF));
      var high = Math.max(implied, Math.round(q.tvl_usd * highM * growth * ageF));
      var conf = reasons.length === 0 ? 'high' : (reasons.length === 1 ? 'medium' : 'low');
      var chains = (q.chains || []).slice().sort();
      scored.push({
        slug: q.slug, name: q.name, category: q.category, tvl: q.tvl_usd, chg: chg,
        ageDays: ageKnown ? ageDays : null, listed: q.listed_at, chains: chains,
        implied: implied, low: low, high: high, conf: conf, reasons: reasons, flags: flags,
        multiple: multiple, lowM: lowM, highM: highM, growth: growth, ageF: ageF,
        peers: cat ? cat.n : 0, catFallback: catFallback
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
      // Farm steps need the rank (capital tier, variants), so they are generated
      // here, after ranking, not during scoring.
      var plan = farmSteps(row, snapshot.as_of);
      row.steps = plan.steps;
      rows.push({ slug: row.slug, name: row.name, rank: row.rank, implied_value_usd: row.implied, farm_steps: row.steps });
      radarRows.push([row.slug, row.name, row.category, row.tvl, row.chg, row.ageDays, row.implied, row.low, row.high, row.conf, row.flags.join(','), Math.round(row.multiple * 10000) / 10000, Math.round(row.growth * 1000) / 1000, Math.round(row.ageF * 1000) / 1000, row.peers, row.reasons.join(','), row.steps, plan.effort, row.chains.length, row.chains.slice().sort()]);
    }
    var heldRows = [];
    for (var h = 0; h < held.length; h++) heldRows.push([held[h].slug, held[h].name, held[h].category, held[h].tvl_usd]);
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
        peers: bench.peers,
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

  globalThis.RadarModel = { PARAMS: DEFAULTS, buildBoard: buildBoard, fmtUsd: fmtUsd, FEE_TX: FEE_TX, productExcluded: productExcluded, recordsNoToken: recordsNoToken, familyOf: familyOf, heldOut: heldOut, HELD_OUT_REASON: HELD_OUT_REASON };
})();
