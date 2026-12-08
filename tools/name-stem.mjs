// tools/name-stem.mjs — A3 measurement: the candidate name-stem screen.
// Candidate rule: a board candidate (not on the watchlist) whose normalized name or
// slug begins with the full name or slug stem (at least 4 letters, on a word
// boundary) of a protocol that records a token is held out, with the reason
// "name extends that of a protocol that records a token". Generic and data-derived:
// no list of names anywhere; every stem comes from the snapshot itself.
// This script only MEASURES: it prints every row the rule would catch, the matched
// tokened protocol and the stem, so a human can judge whether each catch looks like
// a real derivative. Dev only. Usage: node tools/name-stem.mjs
import { readFileSync } from 'node:fs';
import { farmSteps } from './playbooks.mjs';
import { TABLES } from './playbook-data.mjs';

const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;

const watch = new Set(snap.watchlist);
const board = M.buildBoard(snap, { stepsFn: farmSteps, tables: TABLES }).rows; // 213 ranked rows
const bySlug = {};
for (const p of snap.protocols) bySlug[p.slug] = p;

// Stems of one tokened protocol: its full normalized name (words), its slug, and its
// slug with a trailing version suffix stripped (-v2, -v2.1, -1.0). Stem length counts
// alphanumerics only and must be >= 4.
function stemsOf(p) {
  const out = new Set();
  const nameNorm = p.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (nameNorm.replace(/[^a-z0-9]/g, '').length >= 4) out.add(nameNorm);
  const slug = p.slug.toLowerCase();
  if (slug.replace(/[^a-z0-9]/g, '').length >= 4) out.add(slug);
  const stripped = slug.replace(/(-v\d+(\.\d+)?|-\d+\.\d+)$/, '');
  if (stripped !== slug && stripped.replace(/[^a-z0-9]/g, '').length >= 4) out.add(stripped);
  return [...out];
}
function normName(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

const tokened = snap.protocols.filter((p) => !M.noToken(p));
const stemIndex = []; // {stem, sep, proto}
for (const p of tokened) {
  for (const s of stemsOf(p)) {
    // A stem with spaces matches name words; a stem with hyphens (a slug) matches slugs.
    stemIndex.push({ stem: s, proto: p });
  }
}
stemIndex.sort((a, b) => b.stem.length - a.stem.length);

const caught = [];
for (const r of board) {
  if (watch.has(r.slug)) continue; // never hold out a watchlist slug
  const q = bySlug[r.slug];
  const qName = normName(q.name), qSlug = q.slug;
  for (const { stem, proto } of stemIndex) {
    // A stem matches in both forms: as words against the name ("rocket pool" vs
    // "Rocket Pool V2") and as a slug against the slug ("rocket-pool" vs
    // "rocket-pool-v2"). Either form needs a word boundary after the stem.
    const stemWords = stem.replace(/-/g, ' ');
    const stemSlug = stem.replace(/ /g, '-');
    const hit = (qName === stemWords || qName.startsWith(stemWords + ' ')) ||
      (qSlug === stemSlug || qSlug.startsWith(stemSlug + '-'));
    if (hit) { caught.push({ row: r, proto, stem }); break; }
  }
}
console.log('board rows: ' + board.length + ' | tokened protocols: ' + tokened.length +
  ' | stems: ' + stemIndex.length + ' | caught: ' + caught.length);
console.log('board after adopting: ' + (board.length - caught.length) +
  ' rows, outside watchlist ' + (board.filter((r) => !watch.has(r.slug)).length - caught.length));
console.log('');
for (const c of caught) {
  const p = c.proto;
  console.log('- ' + c.row.slug + ' | ' + c.row.name + ' | ' + bySlug[c.row.slug].category +
    ' | TVL $' + bySlug[c.row.slug].tvl_usd.toLocaleString('en-US') + ' | rank ' + c.row.rank +
    ' | stem "' + c.stem + '" | matched tokened: ' + p.name + ' (' + p.slug +
    ', symbol ' + (p.symbol || 'null') + ', mcap ' + (p.mcap_usd === null ? 'null' : '$' + p.mcap_usd.toLocaleString('en-US')) + ')');
}
