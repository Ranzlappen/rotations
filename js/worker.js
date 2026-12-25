// Search thread. One database per worker; jobs are cancelled by sending a newer one.
import { makeDb } from './core/db.js';
import { makePlan, valueActs, play, metrics, Annealer, beam, pack, unpack } from './core/optimize.js';
import { gearSearch } from './core/gearopt.js';
let db = null, job = 0;
const breathe = () => new Promise(r => setTimeout(r));
onmessage = async ({ data: m }) => {
  if (m.type === 'db') { db = makeDb(m.raw); return; }
  if (m.type === 'stop') { job++; return; }
  const id = ++job, post = o => postMessage({ id: m.id, ...o });
  try {
    if (m.type === 'gear') { const g = gearSearch(m.build, db, m); let s = g.next(); while (!s.done) { if (id !== job) return; post({ type: 'gear-progress', ...s.value }); await breathe(); s = g.next(); } post({ type: 'gear', ...s.value }); return; }
    if (m.type !== 'opt') return;
    const P = makePlan(m.build, db, { rec: m.rec, env: m.env, horizon: m.horizon }); valueActs(P); let seq = m.seq ? unpack(P, m.seq) : P.seq0;
    if (!seq) { const g = beam(P, m.weights, { width: 14 + 6 * (m.seed % 3), win: m.win }); let s = g.next(); while (!s.done) { if (id !== job) return; post({ type: 'beam', t: s.value.t }); await breathe(); s = g.next(); } seq = s.value; }
    const A = new Annealer(P, seq, m.weights, { seed: m.seed * 7919 + (Date.now() & 0xffff), win: m.win, T0: m.T0, ref: m.ref }), t0 = Date.now(); let last = 0;
    while (Date.now() - t0 < m.ms) { if (id !== job) return; A.step(120, (m.p0 || 0) + (m.p1 - m.p0 || 1) * (Date.now() - t0) / m.ms); if (Date.now() - last > 400) { last = Date.now(); post({ type: 'progress', score: A.bestS, n: A.n, dps: metrics(P, play(P, A.best, { fill: false })).dps }); } await breathe(); }
    post({ type: 'done', score: A.bestS, n: A.n, seq: pack(P, A.best) });
  } catch (e) { post({ type: 'error', message: e.message, stack: e.stack }); }
};
