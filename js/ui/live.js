// Pure helpers for merging freshly fetched API records into the shipped database.
export const factKey = o => JSON.stringify([o.f || 0, o.tf || 0]);
const names = { D: x => `${x[3] || 'Damage'} ${x[1] > 1 ? x[1] + '×' : ''}${+x[2].toFixed(3)}`, B: x => `${x[3] > 1 ? x[3] + '× ' : ''}${x[1]} ${x[2]}s`, R: x => `Recharge ${x[1]}s`, P: x => `${x[1]} ${x[2]}%`, N: x => `${x[1]} ${x[2]}`, T: x => `${x[1]} ${x[2]}s`, A: x => `${x[4] || x[1]} ${x[2]}` };
const say = x => x && names[x[0]] ? names[x[0]](x) : null;
export function diffFacts(a, b) { const A = (a.f || []).map(say).filter(Boolean), B = (b.f || []).map(say).filter(Boolean); return { was: A.filter(x => !B.includes(x)), now: B.filter(x => !A.includes(x)) }; }
/** Merge a freshly fetched record into the shipped one, keeping measured timings and wiki data. */
export function mergeSkill(old, now) {
  const m = { ...old, ...now, tm: old.tm, ct: old.ct, w: old.w, rd: old.rd, up: old.up };
  if (factKey(old) === factKey(now)) return m;
  const D = o => (o.f || []).filter(x => x && x[0] === 'D').reduce((s, x) => s + x[1] * x[2], 0), a = D(old), b = D(now);
  if (a > 0 && b > 0 && Math.abs(a - b) > 1e-6) m.kx = b / a; // learned coefficients move with the tooltip
  const cond = o => JSON.stringify((o.f || []).filter(x => x && x[0] === 'B')); if (cond(old) !== cond(now)) { m.w = undefined; m.cx = 1; }
  const R = o => (o.f || []).find(x => x && x[0] === 'R')?.[1]; if (R(old) !== R(now)) m.rd = undefined;
  m.changed = 1; return m;
}
