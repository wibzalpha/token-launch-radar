// tools/playbook-data.mjs — the data tables the plan generator reads.
//
// Moved out of dashboard/model.js in V4 Part 0b so the dossier text
// (65,536-byte cap) can hold the G1-G8 features. main.ts passes TABLES
// to buildBoard and writes it into data.js; the page reads it there.
// The generator, the fee-tier and cost math, the time math, the exit
// rule and net economics stay in dashboard/model.js. No side effects.
export const TABLES = {
  excludedCategories:   {
      'Bridge': 1, 'Canonical Bridge': 1, 'Liquid Staking': 1,
      'Liquid Restaking': 1, 'Restaked BTC': 1, 'CEX': 1
    },
  exchangePrefixes:   ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'],
  heldOutReason:   'no protocol is held out: every above-floor protocol that records no token is ranked; the one family duplicate is listed in the ledger',
  playbooks:   {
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
    },
  families:   {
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
    },
  chainDisplay:   { 'Binance': 'Binance (BNB Chain)' },
  chainTiers:   ['Arbitrum', 'Optimism', 'Base', 'Polygon', 'Linea', 'Blast',
      'Unichain', 'zkSync Era', 'Scroll', 'Sonic', 'Berachain', 'Solana', 'Sui', 'Aptos',
      'Avalanche', 'Binance', 'Cronos', 'Celo', 'Gnosis', 'Monad', 'Hyperliquid L1',
      'Plasma', 'Robinhood Chain', 'Plume Mainnet', 'Flare', 'Bitcoin', 'Ethereum'],
  noClaim:   'The snapshot records no launch date, points program or audit, so none is claimed here.',
  // Plan sentences (V5 Part 0b): the farm-step wording moved out of
  // dashboard/model.js; ~N~ placeholders are filled by fmtT there.
  // The generator, fee/time math and exit rule stay in model.js.
  plan:   {
      start: 'Start with ~0~ on ~1~: ~2~.~3~',
      caveat: ' First check liquidity on this chain: the snapshot lists chains, not per-chain TVL.',
      whyOnly: 'its only listed chain',
      whyCheapest: 'cheapest-fee chain of its listed chains',
      whyFirst: 'no listed chain is in the fee-tier table, so the first alphabetically is used',
      setAside: 'Set aside ~0~ test capital for a ~1~ S TVL protocol. Keep the rest in your wallet until the first step clears.',
      chgNone: 'No 7-day TVL change in the snapshot, so watch for any new movement.',
      chgSome: '7-day change ~0~% S: look for a reversal or a continuation.',
      weekly: 'Check the position weekly: watch ~0~. ~1~ Checking costs no transaction.',
      exit: 'Exit if TVL falls below ~0~ S or the 7-day change drops below ~1~% S (5th percentile of the board). Main risks for a ~2~ protocol: ~3~.',
      whyChgNone: 'no 7-day TVL change in the snapshot',
      whyChg: 'TVL ~0~% S in 7 days',
      whyAgeNone: 'listing date unknown, so age is not known',
      whyAge: 'tracked since ~0~ (~1~d S)~2~',
      whyCohort: ' — this date is a bulk-onboarding date for a cohort of protocols, so the age is low-confidence'
    },
  dataWords:   { 'age-unknown': 'age missing', 'age-low-confidence': 'age low-confidence', 'change-unknown': '7-day change missing', 'extreme-7d-move': 'big 7-day move' },
};
