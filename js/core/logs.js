// Elite Insights JSON (dps.report "getJson" or a local export) -> the compact log format used everywhere else.
const strip = s => (s || '').replace(/<[^>]+>/g, '');
const BOONS = new Set(['Might', 'Fury', 'Quickness', 'Alacrity', 'Swiftness', 'Vigor', 'Regeneration', 'Protection', 'Resolution', 'Resistance', 'Stability', 'Aegis']);
/** Players in a report, without account names. */
export const players = d => (d.players || []).map((p, i) => ({ i, name: p.name, spec: p.profession, dps: p.dpsTargets?.[0]?.[0]?.dps ?? p.dpsAll?.[0]?.dps ?? 0 }));
export function fromEI(d, who = 0) {
  const p = d.players?.[who]; if (!p) throw new Error('This report has no player data.'); if (!p.rotation?.length) throw new Error('This report has no rotation data.');
  const tg = d.targets[0], ph = d.phases[0], nm = id => d.skillMap['s' + id]?.name || d.buffMap['b' + id]?.name || String(id);
  const up = {}, self = {}, tc = {};
  for (const x of p.buffUptimes || []) { const n = d.buffMap['b' + x.id]?.name, u = x.buffData[0]; if (n && u.uptime > 0.05) (BOONS.has(n) ? up : self)[n] = [+u.uptime.toFixed(2), +(u.presence || 0).toFixed(1), +(u.generated?.[p.name] || 0).toFixed(2)]; }
  for (const x of tg?.buffs || []) { const n = d.buffMap['b' + x.id]?.name, u = x.buffData[0]; if (n && u.uptime > 0.01) tc[n] = [+u.uptime.toFixed(2), +(u.generated?.[p.name] || 0).toFixed(2)]; }
  const casts = p.rotation.flatMap(r => r.skills.map(s => [s.castTime, r.id, s.duration, s.timeGained < 0 ? 1 : 0])).sort((x, y) => x[0] - y[0]);
  const minions = (p.minions || []).map(m => ({ n: m.name, dist: (m.totalDamageDist?.[0] || []).filter(x => x.totalDamage > 0).map(x => [x.id, nm(x.id), x.totalDamage, x.connectedHits ?? x.hits, x.indirectDamage ? 1 : 0]) }));
  const T = p.dpsTargets?.[0]?.[0];
  return {
    dur: ph.end - ph.start, start: ph.start, build: d.gW2Build, dps: T?.dps ?? p.dpsAll[0].dps, pdps: T?.powerDps, cdps: T?.condiDps, hp: tg?.totalHealth, tou: tg?.toughness, bb: p.dpsAll[0].breakbarDamage,
    weapons: p.weapons, boons: up, self, tc, casts, minions,
    dist: p.totalDamageDist[0].filter(x => x.totalDamage > 0 || x.hits).map(x => [x.id, nm(x.id), x.totalDamage, x.connectedHits ?? x.hits, x.indirectDamage ? 1 : 0, x.crit || 0]),
    mods: (p.damageModifiersTarget?.[0] || p.damageModifiers || []).map(m => { const x = m.damageModifiers[0], q = d.damageModMap['d' + m.id] || {}; return [q.name, strip((q.description || '').replace(/<br>/g, '; ')), x.totalHitCount ? +(x.hitCount / x.totalHitCount).toFixed(3) : 0, Math.round(x.damageGain)]; }),
  };
}
/** dps.report permalink -> JSON address (the service allows cross-origin reads). */
export function reportUrl(text) { const m = text.trim().match(/https?:\/\/((?:[ab]\.)?dps\.report)\/([\w-]+)/); return m ? `https://${m[1]}/getJson?permalink=${m[2]}` : null; }

const SWAP = -2;
/** Side-by-side of two logs or rotations: cast counts and idle time. `casts` = [[t, id, dur], ...] */
export function compareCasts(a, b, durA, durB, name) {
  const n = l => { const m = new Map(); for (const c of l) if (c[1] !== SWAP) m.set(c[1], (m.get(c[1]) || 0) + 1); return m; }, A = n(a), B = n(b), rows = [];
  for (const id of new Set([...A.keys(), ...B.keys()])) { const x = A.get(id) || 0, y = B.get(id) || 0, want = y * durA / durB; rows.push({ id, n: name(id), you: x, ref: y, want, d: x - want }); }
  return rows.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
}
export function idle(casts, dur) { let end = 0, gap = 0; for (const [t, , d] of casts) { if (d <= 50 || t < 0) continue; if (t > end) gap += t - end; end = Math.max(end, t + d); } return (gap + Math.max(0, dur - end)) / dur; }
