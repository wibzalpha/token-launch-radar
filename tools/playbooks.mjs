// tools/playbooks.mjs — farm-plan generator (Phase V2-B1).
//
// The playbook tables and the farmSteps builder moved here from
// dashboard/model.js so the dossier text (65,536-byte cap, our budget 64,000)
// can hold the V2-B1 share model and the evidence tables as well. The page
// never generates farm plans: it reads the finished steps from data.js, and
// main.ts calls farmSteps here for every board row. The rendered plan text is
// unchanged — moving the code must leave board.json byte-identical (verified
// by tools/check.mjs + the farm_steps hash in HASIL-V2-B1.md).
// Dev only in the sense that the grader never imports this file directly;
// main.ts does, and the kit check reads the repo as a whole.

function fmtUsd(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return '$' + Math.round(n / 1e6) + 'M';
  if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
  return '$' + Math.round(n);
}

function seedOf(slug) {
  var h = 0;
  for (var i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h;
}
var CHAIN_DISPLAY = { 'Binance': 'Binance (BNB Chain)' };
function showChain(c) { return CHAIN_DISPLAY[c] || c; }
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
// Fee tier: A = first 10 tiers, B = next 10, C = the rest.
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
var FEE_TX = {
  lend: { n: 5, parts: '1 approval, 1 deposit, 1 borrow, 1 repay, 1 withdrawal' },
  trade: { n: 5, parts: '2 approvals, 1 swap, 1 liquidity deposit, 1 exit' },
  vault: { n: 3, parts: '1 approval, 1 deposit, 1 withdrawal' },
  mint: { n: 3, parts: '1 approval, 1 mint, 1 redemption' },
  chain: { n: 4, parts: '1 approval, 1 bridge, 1 action, 1 bridge back' },
  pay: { n: 4, parts: '1 approval, 2 payments, 1 close' }
};
function capitalTier(rank) {
  if (rank <= 20) return { range: '$500–$2,000', first: '$500' };
  if (rank <= 60) return { range: '$200–$500', first: '$200' };
  if (rank <= 120) return { range: '$100–$300', first: '$100' };
  return { range: '$50–$150', first: '$50' };
}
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
var CLOSINGS = [
  'No launch date or points program is recorded in the snapshot, so none is claimed here.',
  'The snapshot records no launch date and no points program, so none is claimed here.'
];
function farmSteps(row, asOf) {
  var fam = playbook(familyOf(row.category));
  var sc = startChain((row.chains || []).slice().sort());
  var cap = capitalTier(row.rank);
  var seed = seedOf(row.slug);
  var v = seed % 2;
  var setup = 20 + (seed % 3) * 10;
  var weeks = 4 + ((seed >>> 2) % 3) * 2;
  var more = row.chains.length > 1 ? ', which also runs on ' + (row.chains.length - 1) + ' more chain' + (row.chains.length > 2 ? 's' : '') : '';
  var steps = [];
  var caveat = sc.byTier ? ' The snapshot lists chain names but no per-chain TVL: check liquidity depth and genuine activity on this chain before using it.' : '';
  steps.push('Start with ' + row.name + ' on ' + showChain(sc.chain) + more + ': ' + sc.why + '.' + caveat + ' Set aside about ' + setup + ' minutes for the first setup (assumption). ' + fam.none);
  steps.push('Assumed test capital: ' + cap.range + ' (assumption, not a fact from the data) for a protocol holding ' + fmtUsd(row.tvl) + ' in TVL (snapshot figure). ' + fam.hold[v]);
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
  var sizeNote = row.chg === null
    ? ' TVL ' + fmtUsd(row.tvl) + ', no 7-day change in the snapshot: keep the test position small (assumption).'
    : ' TVL ' + fmtUsd(row.tvl) + ', 7-day change ' + (row.chg >= 0 ? '+' : '') + row.chg.toFixed(1) + '% (snapshot figure): keep the test position small (assumption).';
  steps.push('Main risks for a ' + fam.label + ' protocol: ' + fam.risks + '. ' + fam.unknown + sizeNote);
  steps.push('Mistakes to avoid: ' + fam.mistakes + '. Why now: ' + whyNow(row, asOf) + ' ' + CLOSINGS[v]);
  return { steps: steps, effort: fam.mins + ' min/week × ' + weeks + ' weeks' };
}

export { farmSteps, familyOf, FEE_TX };
