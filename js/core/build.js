// Converts a benchmark record (raw item/stat ids) into the app's editable build format.
import { SLOTS, statIndex, gearStats, TWO_HANDED } from './stats.js';
const INF = { 39620: 'pow', 39619: 'cd', 39621: 'pre', 85971: 'exp' };
export const PROFS = ['Guardian', 'Warrior', 'Engineer', 'Ranger', 'Thief', 'Elementalist', 'Mesmer', 'Necromancer', 'Revenant'];
export const capital = s => s[0].toUpperCase() + s.slice(1);
export function fromBench(rec, G) {
  const r = rec.build, al = i => G.alias?.[i] || i, nm = id => G.stats[id]?.n || "Berserker's";
  const inf = {}; if (r.infusions.length) { const n = r.infusions.length; r.infusions.forEach((i, k) => inf[INF[i] || 'pow'] = Math.floor(18 / n) + (k < 18 % n ? 1 : 0)); }
  const b = {
    prof: capital(rec.prof), name: `${rec.name} — ${rec.sub || ''}`, bench: rec.slug,
    specs: r.specs.map(([id, t]) => ({ id, traits: t.slice() })), skills: r.skills.slice(), legends: [],
    weapons: r.weapons.map(w => w.slice()), sigils: r.sigils.map(s => s.map(al)), rune: al(r.rune), relic: al(r.relic), food: r.food, util: r.util, infusions: inf,
    gear: Object.fromEntries(SLOTS.map(s => [s, nm(r.gear[s])])), weaponStats: (r.gear.w || []).map(w => w.map(nm)),
  };
  // A set listed with a single one-hander shares the other hand; the log knows which weapon that is.
  if (b.weapons.length === 2) for (const i of [0, 1]) {
    const w = b.weapons[i], o = b.weapons[1 - i]; if (w.length !== 1 || TWO_HANDED.has(w[0]) || o.length !== 2) continue;
    const l = rec.log_?.weapons || [], offOnly = ['Shield', 'Torch', 'Focus', 'Warhorn'].includes(w[0]);
    const pair = [[l[0], l[1]], [l[2], l[3]]].find(p => p.includes(w[0]) && String(p) !== String(o) && !p.includes('Unknown') && !p.includes('2Hand')) || (offOnly ? [o[0], w[0]] : w), k = pair[0] === w[0] && pair[1] !== w[0] ? 1 : 0;
    if (pair.length < 2) continue; const other = a => k ? [a[i]?.[0], a[1 - i]?.[1]] : [a[1 - i]?.[0], a[i]?.[0]];
    if (b.sigils[i]?.length === 1) b.sigils[i] = other(b.sigils).filter(Boolean); if (b.weaponStats[i]?.length === 1) b.weaponStats[i] = other(b.weaponStats).filter(Boolean); b.weapons[i] = pair.slice();
  }
  if (['Engineer', 'Elementalist'].includes(b.prof) && b.weapons.length > 1) { b.weapons.length = 1; b.sigils.length = 1; b.weaponStats.length = 1; }
  if (b.weapons.length === 2 && String(b.weapons[0]) === String(b.weapons[1]) && String(b.sigils[0]) === String(b.sigils[1])) { b.weapons.pop(); b.sigils.pop(); b.weaponStats.pop(); }
  statIndex(G);
  // The page does not say how many of each infusion are used; recover the split from its attribute panel.
  if (r.infusions.length === 2 && rec.panel) {
    const [a, c] = r.infusions.map(i => INF[i]), P = { pow: 'Power', pre: 'Precision', cd: 'Condition Damage', exp: 'Expertise' };
    if (a && c && a !== c) { const g = gearStats({ ...b, infusions: {} }, G, 0), n = Math.round((rec.panel[P[c === 'pow' ? a : c]] - g[c === 'pow' ? a : c]) / 5); if (n > 0 && n < 18) { b.infusions[c === 'pow' ? a : c] = n; b.infusions[c === 'pow' ? c : a] = 18 - n; } }
  }
  return b;
}
