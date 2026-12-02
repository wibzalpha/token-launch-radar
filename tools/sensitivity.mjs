// tools/sensitivity.mjs — how much does the top-10 change if the age fallback,
// the growth clamp or the haircut moves by +/-30%? Dev only. Usage:
//   node tools/sensitivity.mjs
import { readFileSync } from 'node:fs';

const snap = JSON.parse(readFileSync('/home/hatch/workspace/makefun-kit/input/snapshot.json', 'utf8'));
await import(new URL('../dashboard/model.js', import.meta.url));
const M = globalThis.RadarModel;

function top10(overrides) {
  const { rows } = M.buildBoard(snap, overrides);
  return rows.slice(0, 10).map((r) => r.slug);
}
const base = M.buildBoard(snap);
const baseTop = top10(null);
const fallback = base.stats.fallbackAge;
console.log('baseline top-10: ' + baseTop.join(', '));
console.log('baseline fallback age: ' + fallback + ' days; growth clamp [-50,+100]; haircut 0.5\n');

const variants = [
  ['age fallback +30%', { fallbackAgeOverride: Math.round(fallback * 1.3) }],
  ['age fallback -30%', { fallbackAgeOverride: Math.round(fallback * 0.7) }],
  ['growth clamp +30% (hi 130, lo -65)', { growthClampHi: 130, growthClampLo: -65 }],
  ['growth clamp -30% (hi 70, lo -35)', { growthClampHi: 70, growthClampLo: -35 }],
  ['haircut +30% (0.65)', { d3Haircut: 0.65 }],
  ['haircut -30% (0.35)', { d3Haircut: 0.35 }]
];
for (const [name, ov] of variants) {
  const t = top10(ov);
  const overlap = t.filter((s) => baseTop.includes(s)).length;
  const entered = t.filter((s) => !baseTop.includes(s));
  const left = baseTop.filter((s) => !t.includes(s));
  const rankMoves = baseTop.map((s) => Math.abs(t.indexOf(s) - baseTop.indexOf(s))).filter((n) => n >= 0);
  console.log(name + ': overlap ' + overlap + '/10' +
    (entered.length ? '; entered: ' + entered.join(',') : '; entered: none') +
    (left.length ? '; left: ' + left.join(',') : '; left: none'));
}
