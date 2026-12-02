// tools/profile.mjs — DEV ONLY, throwaway profiling for Phase 1.
// Reads the kit snapshot (read-only, never copied into the repo) and prints
// deterministic aggregate tables: schema/null counts, token-status splits,
// watchlist-rule filter stages, data-quality flags, per-category stats and
// borderline candidates. main.ts must NOT depend on this file.
// Usage: node tools/profile.mjs [path/to/snapshot.json] [out.json]
// Defaults: ../makefun-kit/input/snapshot.json (relative to repo root),
// out: /tmp/token-radar-profile.json
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const snapPath = process.argv[2] || resolve(repo, "../makefun-kit/input/snapshot.json");
const outPath = process.argv[3] || "/tmp/token-radar-profile.json";

const snap = JSON.parse(readFileSync(snapPath, "utf8"));
const P = snap.protocols;
const W = new Set(snap.watchlist);

const num = (a) => a.filter((x) => typeof x === "number");
const sortedNums = (a) => num(a).slice().sort((x, y) => x - y);
const median = (a) => {
  const s = sortedNums(a);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (a) => num(a).reduce((t, x) => t + x, 0);
const pct = (n, d) => (d ? +(100 * (n / d)).toFixed(2) : null);
const money = (n) => (n == null ? null : Math.round(n));

function dist(field) {
  const r = { total: P.length, null: 0, emptyString: 0, emptyArray: 0, types: {}, min: null, max: null };
  for (const p of P) {
    const v = p[field];
    const t = v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
    r.types[t] = (r.types[t] || 0) + 1;
    if (v === null) r.null++;
    if (v === "") r.emptyString++;
    if (Array.isArray(v) && v.length === 0) r.emptyArray++;
    if (typeof v === "number") {
      if (r.min === null || v < r.min) r.min = v;
      if (r.max === null || v > r.max) r.max = v;
    }
  }
  return r;
}

// --- token status ---------------------------------------------------------
const hasToken = (p) => p.gecko_id !== null || p.symbol !== null;
const noToken = (p) => p.gecko_id === null && p.symbol === null;
const tokenBoth = P.filter((p) => p.gecko_id !== null && p.symbol !== null);
const tokenGeckoOnly = P.filter((p) => p.gecko_id !== null && p.symbol === null);
const tokenSymbolOnly = P.filter((p) => p.gecko_id === null && p.symbol !== null);
const noTokenAll = P.filter(noToken);
const tokenMcapNull = P.filter((p) => hasToken(p) && p.mcap_usd === null);
const tokenMcapSet = P.filter((p) => hasToken(p) && p.mcap_usd !== null);
const noTokenMcapSet = P.filter((p) => noToken(p) && p.mcap_usd !== null);

// --- watchlist rule, reconstructed from the 10 available fields -----------
const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATS = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const EXCHANGES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];
const WORD_RE = /\b(wrapped|staked|staking)\b/i;
const hasVersion = (p) => VERSION_RE.test(p.name);
const hasWord = (p) => WORD_RE.test(p.name);
const exchangePrefixed = (p) => EXCHANGES.some((e) => p.name.startsWith(e));
const catExcluded = (p) => p.category !== null && EXCLUDED_CATS.has(p.category);

const stages = [];
let cur = P.slice();
const stage = (label, fn) => {
  cur = cur.filter(fn);
  stages.push({ label, count: cur.length, removed: P.length - cur.length });
  return cur;
};
stage("all protocols", () => true);
stage("tvl >= floor 50M", (p) => p.tvl_usd >= snap.floor_usd);
stage("+ records no token (gecko+symbol null)", noToken);
stage("+ name has no version marker", (p) => !hasVersion(p));
stage("+ category not in excluded set", (p) => !catExcluded(p));
stage("+ name has no whole word wrapped/staked/staking", (p) => !hasWord(p));
stage("+ name does not begin with an exchange name", (p) => !exchangePrefixed(p));
const reconstructed = new Set(cur.map((p) => p.slug));
const reconNotInWatchlist = [...reconstructed].filter((s) => !W.has(s)).sort();
const watchlistNotInRecon = [...W].filter((s) => !reconstructed.has(s)).sort();

// --- data quality ----------------------------------------------------------
const slugCounts = {};
const nameCounts = {};
for (const p of P) {
  slugCounts[p.slug] = (slugCounts[p.slug] || 0) + 1;
  nameCounts[p.name] = (nameCounts[p.name] || 0) + 1;
}
const dupSlugs = Object.entries(slugCounts).filter(([, n]) => n > 1).map(([s]) => s).sort();
const dupNames = Object.entries(nameCounts).filter(([, n]) => n > 1).map(([s]) => s).sort();
const sortedBySlug = P.every((p, i, a) => i === 0 || a[i - 1].slug <= p.slug);
const watchlistSorted = snap.watchlist.every((s, i, a) => i === 0 || a[i - 1] <= s);
const watchlistAllInProtocols = [...W].every((s) => slugCounts[s] === 1);
const zeroTvl = P.filter((p) => p.tvl_usd === 0);
const negTvl = P.filter((p) => p.tvl_usd < 0);
const below5M = P.filter((p) => p.tvl_usd < 5_000_000);
const changeNull = P.filter((p) => p.change_7d === null);
const changeOut = P.filter((p) => p.change_7d !== null && Math.abs(p.change_7d) > 100).sort((a, b) => b.change_7d - a.change_7d);
const listedNull = P.filter((p) => p.listed_at === null);
const listedFuture = P.filter((p) => p.listed_at !== null && p.listed_at > snap.as_of);
const listedBad = P.filter((p) => p.listed_at !== null && !/^\d{4}-\d{2}-\d{2}$/.test(p.listed_at));
const chainsEmpty = P.filter((p) => p.chains.length === 0);
const chainsDup = P.filter((p) => new Set(p.chains).size !== p.chains.length);
const catNull = P.filter((p) => p.category === null);
const mcapGTTvl = P.filter((p) => p.mcap_usd !== null && p.mcap_usd > p.tvl_usd);
const topTvl = P.slice().sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 10);
const chainCounts = {};
for (const p of P) for (const c of new Set(p.chains)) chainCounts[c] = (chainCounts[c] || 0) + 1;
const topChains = Object.entries(chainCounts).sort((a, b) => b[1] - a[1]).slice(0, 10);

// --- per-category stats ----------------------------------------------------
function catStats(rows) {
  const byCat = {};
  for (const p of rows) {
    const c = p.category === null ? "(null)" : p.category;
    (byCat[c] = byCat[c] || []).push(p);
  }
  return Object.entries(byCat)
    .map(([cat, rs]) => ({
      category: cat,
      count: rs.length,
      tvl_sum: money(sum(rs.map((p) => p.tvl_usd))),
      tvl_min: money(Math.min(...rs.map((p) => p.tvl_usd))),
      tvl_median: money(median(rs.map((p) => p.tvl_usd))),
      tvl_max: money(Math.max(...rs.map((p) => p.tvl_usd))),
      mcap_present: rs.filter((p) => p.mcap_usd !== null).length,
      mcap_sum: money(sum(rs.filter((p) => p.mcap_usd !== null).map((p) => p.mcap_usd))),
      mcap_median: money(median(rs.filter((p) => p.mcap_usd !== null).map((p) => p.mcap_usd))),
      mcap_max: money(Math.max(...rs.filter((p) => p.mcap_usd !== null).map((p) => p.mcap_usd), 0)),
    }))
    .sort((a, b) => b.count - a.count);
}

// --- borderline candidates --------------------------------------------------
const slim = (p) => ({
  slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd,
  change_7d: p.change_7d, mcap_usd: p.mcap_usd, listed_at: p.listed_at,
  gecko_id: p.gecko_id, symbol: p.symbol, chains: p.chains, in_watchlist: W.has(p.slug),
});
const floorBand = P.filter((p) => p.tvl_usd >= 40_000_000 && p.tvl_usd < 60_000_000).sort((a, b) => b.tvl_usd - a.tvl_usd);
const report = {
  snapshot: { as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, protocols: P.length, watchlist: snap.watchlist.length, protocols_sorted_by_slug: sortedBySlug, watchlist_sorted: watchlistSorted, watchlist_all_in_protocols: watchlistAllInProtocols },
  schema: Object.fromEntries(["slug", "name", "category", "chains", "tvl_usd", "change_7d", "mcap_usd", "listed_at", "gecko_id", "symbol"].map((f) => [f, dist(f)])),
  token_status: {
    both_present: tokenBoth.length, gecko_only: tokenGeckoOnly.length, symbol_only: tokenSymbolOnly.length,
    no_token_both_null: noTokenAll.length, with_token_any: P.filter(hasToken).length,
    token_mcap_null: tokenMcapNull.length, token_mcap_set: tokenMcapSet.length,
    no_token_but_mcap_set: noTokenMcapSet.length,
    pct_no_token: pct(noTokenAll.length, P.length), pct_token: pct(P.filter(hasToken).length, P.length),
  },
  filter_stages: stages,
  reconstruction: { reconstructed_count: reconstructed.size, recon_not_in_watchlist: reconNotInWatchlist, watchlist_not_in_recon: watchlistNotInRecon },
  quality: {
    dup_slugs: dupSlugs, dup_names: dupNames, dup_name_count: dupNames.length,
    zero_tvl: zeroTvl.length, neg_tvl: negTvl.length, below_5m: below5M.length,
    change_7d_null: changeNull.length, change_7d_abs_gt_100: changeOut.length,
    listed_at_null: listedNull.length, listed_at_future: listedFuture.length, listed_at_bad_format: listedBad.length,
    chains_empty: chainsEmpty.length, chains_with_dup_entries: chainsDup.length, category_null: catNull.length,
    mcap_gt_tvl: mcapGTTvl.length,
    change_7d_min: Math.min(...num(P.map((p) => p.change_7d))),
    change_7d_max: Math.max(...num(P.map((p) => p.change_7d))),
    tvl_min: Math.min(...P.map((p) => p.tvl_usd)), tvl_max: Math.max(...P.map((p) => p.tvl_usd)),
    tvl_sum: money(sum(P.map((p) => p.tvl_usd))), tvl_median: money(median(P.map((p) => p.tvl_usd))),
    chains_per_protocol_min: Math.min(...P.map((p) => p.chains.length)),
    chains_per_protocol_max: Math.max(...P.map((p) => p.chains.length)),
    chains_per_protocol_median: median(P.map((p) => p.chains.length)),
    distinct_categories: Object.keys(Object.fromEntries(P.map((p) => [p.category, 1]))).length,
    distinct_chains: Object.keys(chainCounts).length,
    top_chains: topChains,
  },
  top_tvl: topTvl.map(slim),
  change_outliers: changeOut.map(slim),
  cat_stats_with_token: catStats(P.filter(hasToken)),
  cat_stats_no_token: catStats(noTokenAll),
  candidates: {
    version_marker_no_token_floor: P.filter((p) => noToken(p) && p.tvl_usd >= snap.floor_usd && hasVersion(p)).map(slim),
    wrapped_word_no_token_floor: P.filter((p) => noToken(p) && p.tvl_usd >= snap.floor_usd && hasWord(p)).map(slim),
    exchange_prefix_no_token_floor: P.filter((p) => noToken(p) && p.tvl_usd >= snap.floor_usd && exchangePrefixed(p)).map(slim),
    excluded_category_no_token_floor: P.filter((p) => noToken(p) && p.tvl_usd >= snap.floor_usd && catExcluded(p)).map(slim),
    token_partial_gecko_only: tokenGeckoOnly.map(slim),
    token_partial_symbol_only: tokenSymbolOnly.map(slim),
    token_mcap_null: tokenMcapNull.map(slim),
    no_token_but_mcap_set: noTokenMcapSet.map(slim),
    floor_band_40_60m: floorBand.map(slim),
    recon_not_in_watchlist: reconNotInWatchlist.map((s) => slim(P.find((p) => p.slug === s))),
    category_null: catNull.map(slim),
    listed_at_null_floor_no_token: listedNull.filter((p) => noToken(p) && p.tvl_usd >= snap.floor_usd).map(slim),
    dup_names: dupNames.map((n) => P.filter((p) => p.name === n).map(slim)),
  },
};

writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
console.log(`protocols=${P.length} watchlist=${snap.watchlist.length} as_of=${snap.as_of} floor=${snap.floor_usd}`);
console.log(`no_token=${noTokenAll.length} with_token=${P.filter(hasToken).length} both=${tokenBoth.length} gecko_only=${tokenGeckoOnly.length} symbol_only=${tokenSymbolOnly.length}`);
console.log(`stages: ${stages.map((s) => `${s.label}=${s.count}`).join(" -> ")}`);
console.log(`recon=${reconstructed.size} recon_not_in_watchlist=${reconNotInWatchlist.length} [${reconNotInWatchlist.join(", ")}] watchlist_not_in_recon=${watchlistNotInRecon.length}`);
console.log(`dup_slugs=${dupSlugs.length} dup_names=${dupNames.length} zero_tvl=${zeroTvl.length} neg_tvl=${negTvl.length} below_5m=${below5M.length} change_null=${changeNull.length} listed_null=${listedNull.length} cat_null=${catNull.length} chains_empty=${chainsEmpty.length} mcap_gt_tvl=${mcapGTTvl.length}`);
console.log(`wrote ${outPath}`);
