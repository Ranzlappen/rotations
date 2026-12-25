// Gear search: coordinate descent over stats, upgrades and consumables, scored by replaying the rotation.
import { SLOTS, statIndex } from './stats.js';
import { RELICS, SIGILS } from './mods.js';
import { makePlan, valueActs, play, metrics, unpack, scorer } from './optimize.js';
const WANT = { dps: ['pow', 'pre', 'fer', 'cd', 'exp'], burst: ['pow', 'pre', 'fer', 'cd', 'exp'], cdps: ['pow', 'pre', 'cd', 'exp'], hps: ['heal', 'con', 'pow'], barrier: ['heal', 'con', 'pow'], boons: ['con', 'pow', 'cd'], cleanse: ['con'], bb: ['pow'] };
export function* gearSearch(build, db, opt) {
  const { rec, seq, env, weights, win = 10, lock = {}, minCon = 0 } = opt, G = db.gear, si = statIndex(G); const eat = G.food.find(x => x.id === build.food)?.n, foodDps = rec?.log_ && eat ? (rec.log_.dist.find(x => x[1] === eat)?.[2] || 0) / rec.log_.dur * 1000 : 0; // food that deals damage itself loses it when swapped
  let vals = null, hz = opt.horizon || 0, C = null, f = null, ref = null, n = 0;
  const run = b => { n++; const P = makePlan(b, db, { rec, env, C, relax: false, extra: false, horizon: hz }); C = P.C; if (!vals) { valueActs(P); vals = new Map(P.acts.map(a => [a.id, a.val])); } else for (const a of P.acts) a.val = vals.get(a.id) ?? 0; if (foodDps && b.food !== build.food) P.M.bg = Math.max(0, P.M.bg - foodDps); const Z = play(P, unpack(P, seq), { ser: true, strict: false }); const m = metrics(P, Z, win); if (!ref) { ref = m; f = scorer(P, weights, m, win); } let v = 0, W = 0; for (const k in weights) if (weights[k] > 0) { v += weights[k] * m[k] / Math.max(ref[k], 1e-3); W += weights[k]; } const con = P.M.sets[0].base[7]; if (minCon && con < minCon) v -= (minCon - con) / 500; return [v / W, m]; };
  // Every setup plays the same casts for the same time; a fight to the death would also reward or punish what happens after the plan ends.
  if (!hz) { hz = run(build)[1].time * 0.97; ref = f = null; }
  let cur = structuredClone(build), [best, bm] = run(cur); const start = best, log = [];
  const good = new Set(Object.keys(weights).filter(k => weights[k] > 0).flatMap(k => WANT[k] || []));
  const stats = Object.keys(si).filter(s => { const a = Object.keys(si[s].arm); return a.length >= 3 && a.filter(x => good.has(x)).length >= Math.min(2, a.length) && a.filter(x => !good.has(x)).length <= (a.length > 4 ? 9 : 1); });
  const attempt = (label, mut) => { const b = structuredClone(cur); mut(b); const [v, m] = run(b); if (v > best + 1e-5) { log.push([label, (v / best - 1) * 100]); best = v; bm = m; cur = b; return true; } return false; };
  const all = (b, s) => { for (const k of SLOTS) b.gear[k] = s; b.weaponStats = b.weapons.map(w => w.map(() => s)); };
  if (!lock.stats) for (const s of stats) { attempt(`All ${s}`, b => all(b, s)); yield { best: best / start, n }; }
  const rank = lock.stats ? [] : stats.map(s => { const b = structuredClone(cur); b.gear.Coat = s; b.gear.Amulet = s; return [run(b)[0], s]; }).sort((a, b) => b[0] - a[0]).slice(0, 6).map(x => x[1]);
  for (let round = 0; round < 2; round++) {
    let any = false;
    if (!lock.stats) { for (const k of SLOTS) for (const s of rank) if (cur.gear[k] !== s) { any = attempt(`${k.replace(/\d/, ' $&')}: ${s}`, b => { b.gear[k] = s; }) || any; } yield { best: best / start, n }; for (const s of rank) any = attempt(`Weapons: ${s}`, b => { b.weaponStats = b.weapons.map(w => w.map(() => s)); }) || any; }
    if (!lock.rune) { for (const r of G.runes) any = attempt(`Rune of ${r.n}`, b => { b.rune = r.id; }) || any; yield { best: best / start, n }; }
    if (!lock.sigil) { const L = G.sigils.filter(s => SIGILS[s.n] || /Duration|Critical Chance|Power|Condition Damage/i.test(s.d)); for (let w = 0; w < cur.sigils.length; w++) for (let i = 0; i < cur.sigils[w].length; i++) for (const s of L) if (!cur.sigils[w].includes(s.id)) any = attempt(`Sigil of ${s.n}`, b => { b.sigils[w][i] = s.id; }) || any; yield { best: best / start, n }; }
    if (!lock.relic) { for (const r of G.relics) if (RELICS[r.n]) any = attempt(`Relic of ${r.n}`, b => { b.relic = r.id; }) || any; yield { best: best / start, n }; }
    if (!lock.food) { for (const x of G.food) any = attempt(x.n, b => { b.food = x.id; }) || any; for (const x of G.util) any = attempt(x.n, b => { b.util = x.id; }) || any; yield { best: best / start, n }; }
    if (!lock.infusion) for (const a of ['pow', 'cd', 'pre', 'exp', 'con']) for (const z of ['pow', 'cd', 'pre', 'exp', 'con']) if ((cur.infusions[z] || 0) > 0 && a !== z) any = attempt(`Infusions: ${a}`, b => { b.infusions[a] = (b.infusions[a] || 0) + b.infusions[z]; b.infusions[z] = 0; }) || any;
    if (!any) break;
  }
  return { build: cur, gain: best / start - 1, metrics: bm, log: log.slice(-24), n };
}
