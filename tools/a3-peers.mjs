// tools/a3-peers.mjs — Phase 6 A3: for every board row, check each shown peer
// (top 5 tokened peers of the row's category, by median mcap) for slug/name
// containment in either direction against the row itself, using the snapshot's
// own fields only. Reports every match with the evidence.
import { readFileSync } from 'node:fs';
const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
const R = JSON.parse(readFileSync('/tmp/token-radar-check/out1/data.js', 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));

function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function contains(a, b) { return a.length > 0 && b.length > 0 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0); }

// Rebuild the peer table the way model.js does, but keep the slug of the
// largest-TVL row for each token (model.js keeps only the name).
const byToken = {};
for (const p of snap.protocols) {
  if (p.gecko_id === null && p.symbol === null) continue;
  const key = p.gecko_id !== null ? 'g:' + p.gecko_id : 's:' + p.symbol;
  const t = byToken[key] || (byToken[key] = { mcaps: [], maxTvl: 0, category: p.category, name: p.name, slug: p.slug });
  if (typeof p.mcap_usd === 'number' && p.mcap_usd > 0) t.mcaps.push(p.mcap_usd);
  if (p.tvl_usd > t.maxTvl) { t.maxTvl = p.tvl_usd; t.category = p.category; t.name = p.name; t.slug = p.slug; }
}
function median(a) { const s = a.slice().sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
const peerList = [];
for (const k of Object.keys(byToken).sort()) {
  const t = byToken[k];
  if (!t.mcaps.length || t.maxTvl <= 0) continue;
  peerList.push({ cat: t.category, name: t.name, slug: t.slug, mcap: median(t.mcaps) });
}
peerList.sort((a, b) => b.mcap - a.mcap);
const peers = {};
for (const pl of peerList) {
  if (!peers[pl.cat]) peers[pl.cat] = [];
  if (peers[pl.cat].length < 5) peers[pl.cat].push(pl);
}
// Verify the rebuild matches data.js peers (names only).
let mismatch = 0;
for (const cat of Object.keys(R.peers)) {
  const a = (peers[cat] || []).map((p) => p.name);
  const b = R.peers[cat].map((p) => p[0]);
  if (JSON.stringify(a) !== JSON.stringify(b)) { mismatch++; console.log('MISMATCH', cat, JSON.stringify(a), 'vs', JSON.stringify(b)); }
}
console.log('peer rebuild vs data.js:', mismatch === 0 ? 'MATCH (0 mismatches)' : mismatch + ' mismatches');

// Board rows (from data.js) and their shown peers.
const boardSlugs = new Set(R.rows.map((r) => r[0]));
const bySlug = {};
for (const p of snap.protocols) bySlug[p.slug] = p;
let matches = 0;
for (const row of R.rows) {
  const slug = row[0], name = row[1], cat = row[2];
  const list = peers[cat] || [];
  for (const peer of list) {
    const slugHit = contains(norm(slug), norm(peer.slug));
    const nameHit = contains(norm(name), norm(peer.name));
    if (slugHit || nameHit) {
      matches++;
      console.log('MATCH row=' + slug + ' (' + name + ', ' + cat + ', rank ' + (R.rows.indexOf(row) + 1) + ') peer=' + peer.slug + ' (' + peer.name + ', mcap $' + Math.round(peer.mcap) + ') slugContain=' + slugHit + ' nameContain=' + nameHit);
      // Evidence from the snapshot for this peer.
      const pp = bySlug[peer.slug];
      console.log('  peer snapshot: slug=' + pp.slug + ' name=' + pp.name + ' category=' + pp.category + ' tvl=$' + pp.tvl_usd + ' gecko=' + pp.gecko_id + ' symbol=' + pp.symbol + ' mcap=' + pp.mcap_usd + ' listed=' + pp.listed_at + ' chains=' + pp.chains.join(','));
      const rp = bySlug[slug];
      console.log('  row  snapshot: slug=' + rp.slug + ' name=' + rp.name + ' category=' + rp.category + ' tvl=$' + rp.tvl_usd + ' gecko=' + rp.gecko_id + ' symbol=' + rp.symbol + ' mcap=' + rp.mcap_usd + ' listed=' + rp.listed_at + ' chains=' + rp.chains.join(','));
    }
  }
}
console.log('total containment matches:', matches);
// How many categories have a peer list, and how many distinct peers are shown.
const cats = Object.keys(R.peers).length;
let shown = 0;
for (const c of Object.keys(R.peers)) shown += R.peers[c].length;
console.log('categories with peers:', cats, 'peer entries shown (name+mcap):', shown);
