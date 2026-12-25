// Replays the exact casts of an arcdps log through the simulator.
import { compile, makeAction } from './compile.js';
import { fromBench } from './build.js';
import { newState, advance, begin, CONDS, CI } from './sim.js';
const ATT = { 'Fire Attunement': 'Fire', 'Water Attunement': 'Water', 'Air Attunement': 'Air', 'Earth Attunement': 'Earth', 'Dual Fire Attunement': 'Fire', 'Dual Water Attunement': 'Water', 'Dual Air Attunement': 'Air', 'Dual Earth Attunement': 'Earth' };

/** Self-buff averages seen in a log -> stacks (intensity) or 0..1 uptime (duration). */
export const assumeFrom = L => Object.fromEntries(Object.entries(L.self).map(([k, v]) => [k, v[1] > 0 ? v[0] : v[0] / 100]));
export function envFrom(L) {
  const bo = {}; for (const [k, v] of Object.entries(L.boons)) if (k !== 'Might') bo[k] = v[1] > 0 && v[0] < 3 ? Math.min(1, v[1] / 100) : Math.min(1, v[0] / 100);
  for (const k of ['Fury', 'Quickness', 'Alacrity', 'Swiftness', 'Vigor', 'Regeneration', 'Protection', 'Resolution', 'Resistance', 'Aegis', 'Stability']) bo[k] ??= 0;
  return { might: L.boons.Might?.[0] ?? 0, vuln: Math.min(25, L.tc.Vulnerability?.[0] ?? 0), boons: bo, assume: assumeFrom(L), conds: Object.keys(L.tc).filter(k => CI[k] !== undefined || k === 'Taunt').length };
}
export function replayModel(rec, db, opt = {}) {
  const L = rec.log_, b = opt.build || fromBench(rec, db.gear), M = compile(b, db, { env: { ...envFrom(L), ...(opt.env || {}) }, assumeAll: opt.assumeAll ?? true, bg: opt.bg, calC: opt.calC });
  M.idx = new Map();
  for (const [, id] of L.casts) if (!M.idx.has(id)) { const sk = db.skills.get(id); if (!sk) { M.idx.set(id, -1); continue; } const A = makeAction(M, db, sk, opt.cal); if (opt.unit) { A.K = 1; } M.idx.set(id, M.act.length); M.act.push(A); }
  M.opens = id => opens(db.skills.get(id)); M.finish(); return M;
}
const OFF = 3000;
export function replay(rec, M, opt = {}) {
  const L = rec.log_, S = newState(M); S.by = new Map(); S.css = new Float64Array(5); if (opt.series) S.ser = []; if (opt.cby) S.cby = [];
  const end = L.dur + OFF, n = new Map();
  const step = t => { if (opt.hpByTime !== false) { for (let x = Math.max(S.t, OFF); x + 1000 < t; x += 1000) { S.hpT = M.env.hp * (1 - Math.max(0, x - OFF) / L.dur); advance(M, S, x); } S.hpT = M.env.hp * (1 - Math.max(0, Math.min(t, end) - OFF) / L.dur); } advance(M, S, t); };
  let pt = -1e9, pid = 0, pd = 1;
  for (const [t0, id, dur, cut] of L.casts) {
    const t = t0 + OFF; if (t < 0 || t > end) continue; step(t);
    const echo = id === -2 && t0 - pt <= 5 && pd <= 50 && M.opens(pid); pt = t0; pid = id; pd = dur; // kits and shrouds log a swap of their own
    if (id === -2) { if (!echo) S.ws = M.sets.length > 1 ? 1 - S.ws : 0; for (const e of ['swap']) fireEv(M, S, e); continue; }
    const i = M.idx.get(id); if (i === undefined || i < 0) continue; const A = M.act[i];
    const at = ATT[A.n]; if (at) { S.a2 = A.n.startsWith('Dual') ? at : S.a1; S.a1 = at; fireEv(M, S, 'att:' + at); }
    const frac = cut && dur < A.min * 0.92 ? dur / Math.max(1, A.full) : 1;
    begin(M, S, i, dur, frac); if (frac >= 1 || A.multi) n.set(id, (n.get(id) || 0) + Math.min(1, frac));
  }
  step(end); S.casts = n; return S;
}
import { fireEvent } from './sim.js';
import { opens } from './rules.js';
function fireEv(M, S, e) { fireEvent(M, S, e); }
export { CONDS };
