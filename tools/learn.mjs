#!/usr/bin/env node
// Learns per-skill effective coefficients and condition output from benchmark logs.
// Writes data/learned.json and data/validation.json (leave-one-out accuracy).
import fs from 'node:fs';
import { loadDb, loadBench } from './lib.mjs';
import { replayModel, replay } from '../js/core/replay.js';
import { CONDS, CI, TICK } from '../js/core/sim.js';
import { gaps, logEvidence, SWAP } from '../js/core/rules.js';
const db = loadDb(); db.learned = { skills: {}, procs: {} };
const recs = loadBench().filter(r => r.log_ && r.log_.casts.length > 20);
const wmed = a => { a = a.filter(x => isFinite(x[0])).sort((x, y) => x[0] - y[0]); const W = a.reduce((s, x) => s + x[1], 0); let c = 0; for (const x of a) { c += x[1]; if (c >= W / 2) return x[0]; } return a.at(-1)?.[0]; };
const base = s => s.replace(/\s*\(.*?\)\s*/g, '').trim().toLowerCase();
const DC = CONDS.slice(0, 5);

// ---- pass 1: strikes ------------------------------------------------------------------------
const obs = new Map(), proc = new Map(), per = [];
for (const r of recs) {
  const L = r.log_, M = replayModel(r, db, { unit: true }), S = replay(r, M);
  const byName = new Map(); for (const id of S.casts.keys()) { const n = db.skills.get(id)?.n; if (n && !byName.has(base(n))) byName.set(base(n), id); }
  const trigN = new Map(Object.values(M.trig).flat().filter(t => t.hit).map(t => [base(t.name), t]));
  const agg = new Map(); let un = 0; const unl = [];
  for (const [id, name, dmg, hits, indirect] of L.dist) {
    if (dmg <= 0 || CI[name] !== undefined) continue;
    let to = S.casts.has(id) && (S.by.get(id) || 0) > 0 ? id : byName.get(base(name));
    if (to === undefined || !(S.by.get(to) > 0)) { const T = trigN.get(base(name)); if (T && S.by.get(T.name) > 0) { const k = T.hit * dmg / S.by.get(T.name); (proc.get(T.name) || proc.set(T.name, []).get(T.name)).push([r.slug, k, hits]); } else { un += dmg; unl.push([id, name, dmg, hits]); } continue; }
    const a = agg.get(to) || agg.set(to, [0, 0]).get(to); a[0] += dmg; a[1] += hits;
  }
  for (const m of L.minions) for (const [id, name, dmg, hits] of m.dist) { if (CI[name] !== undefined) continue; const ph = m.n.startsWith('Illusionary ') ? byName.get('phantasmal ' + m.n.slice(12).toLowerCase()) : undefined; if (ph !== undefined && S.by.get(ph) > 0) { const a = agg.get(ph) || agg.set(ph, [0, 0]).get(ph); a[0] += dmg; a[1] += hits; continue; } un += dmg; unl.push([id, m.n + ': ' + name, dmg, hits]); }
  for (const [id, [d, h]] of agg) (obs.get(id) || obs.set(id, []).get(id)).push({ s: r.slug, e: M.elite, k: d / S.by.get(id), h: h / S.casts.get(id), n: S.casts.get(id) });
  for (const id of S.casts.keys()) if (!agg.has(id)) (obs.get(id) || obs.set(id, []).get(id)).push({ s: r.slug, e: M.elite, k: 0, h: 0, n: S.casts.get(id) });
  per.push({ r, un, unl, M });
}
const strikeFor = skip => { const o = {}; for (const [id, a] of obs) { const b = a.filter(x => x.s !== skip); if (!b.length) continue; const k = wmed(b.map(x => [x.k, x.n])), h = wmed(b.map(x => [x.h, x.n])); o[id] = { k: +k.toFixed(4), h: +h.toFixed(2), n: b.reduce((s, x) => s + x.n, 0), l: b.length }; const es = new Set(b.map(x => x.e)); if (es.size > 1) for (const e of es) { const z = b.filter(x => x.e === e), kk = wmed(z.map(x => [x.k, x.n])); if (Math.abs(kk / (k || 1e-9) - 1) > 0.04) (o[id].e ||= {})[e] = +kk.toFixed(4); } } return o; };
const procsFor = skip => { const o = {}; for (const [n, a] of proc) { const b = a.filter(x => x[0] !== skip); if (b.length) o[n] = { k: +wmed(b.map(x => [x[1], x[2]])).toFixed(4), l: b.length }; } return o; };

// ---- pass 2: conditions, multiplicative reconstruction from per-log stack-seconds -------------
db.learned = { skills: strikeFor(null), procs: procsFor(null) };
const C = per.map(({ r }) => {
  const L = r.log_, M = replayModel(r, db), S = replay(r, M, { cby: true });
  const src = {}; for (const c of DC) src[c] = new Map();
  for (const [k, c, ss] of S.cby) if (src[c]) src[c].set(k, (src[c].get(k) || 0) + ss);
  const tgt = {}; for (const c of DC) tgt[c] = (L.tc[c === 'Poison' ? 'Poison' : c]?.[1] || 0) * L.dur / 1000;
  return { slug: r.slug, casts: S.casts, src, tgt, css: S.css, M };
});
function condFor(skip, iters = 30) {
  const g = {}; // multiplier per source per condition
  for (const c of DC) {
    const rows = C.filter(x => x.slug !== skip && x.tgt[c] > 0), m = new Map();
    const w = rows.map(x => { const tot = [...x.src[c].values()].reduce((a, b) => a + b, 0); return { x, eff: tot > 0 ? x.css[CI[c]] / tot : 1.6, ent: [...x.src[c]] }; });
    for (let it = 0; it < iters; it++) {
      const num = new Map(), den = new Map();
      for (const { x, eff, ent } of w) { let p = 0; for (const [k, v] of ent) p += v * (m.get(k) || 1); p *= eff; if (p <= 0) continue; const q = Math.max(0.05, Math.min(20, x.tgt[c] / p)); for (const [k, v] of ent) { const u = v * eff * (m.get(k) || 1) / Math.sqrt(p + 1); num.set(k, (num.get(k) || 0) + u * q); den.set(k, (den.get(k) || 0) + u); } }
      for (const [k, d] of den) { let f = (m.get(k) || 1) * (num.get(k) + 0.15 * d / (m.get(k) || 1)) / (d * 1.15); m.set(k, Math.max(0.1, Math.min(40, f))); }
    }
    g[c] = m;
  }
  return g;
}
const condTo = (g, sk) => { for (const [id, o] of Object.entries(sk)) { const s = db.skills.get(+id); let c0; for (const { M } of C) { const i = M.idx.get(+id); if (i >= 0) { c0 = M.act[i].cond0; break; } } if (!c0) continue; const c = {}; for (const x of c0) if (x.c < 5) { const m = g[CONDS[x.c]].get(+id) ?? 1; c[CONDS[x.c]] = +(x.n * x.d * m).toFixed(2); } if (Object.keys(c).length) o.c = c; } };
const condDmg = L => { const o = {}; for (const [, n, d] of L.dist.concat(...L.minions.map(m => m.dist))) if (CI[n] < 5) o[n] = (o[n] || 0) + d; return o; };
// Residual condition damage per elite spec: catches modifiers and sources that are not modelled.
const residual = (learned, skip) => {
  const keep = db.learned; db.learned = { ...learned, res: {} }; const a = {};
  for (const { r, M: { elite, prof } } of per) { if (r.slug === skip) continue; const S = replay(r, replayModel(r, db)), D = condDmg(r.log_); for (const c of DC) { const sd = S.by.get(c) || 0; if (sd / r.log_.dur < 0.3 || !D[c]) continue; ((a[elite || prof] ||= {})[c] ||= []).push([D[c] / sd, sd]); } }
  db.learned = keep; const o = {}; for (const e in a) { o[e] = DC.map(c => a[e][c] ? +Math.max(0.3, Math.min(3, wmed(a[e][c]))).toFixed(3) : 1); } return o;
};
const tmul = g => { const o = {}; for (const c of DC) for (const [k, v] of g[c]) if (typeof k === 'string') (o[k] ||= {})[c] = +v.toFixed(3); return o; };

const full = strikeFor(null); const g = condFor(null); condTo(g, full);
db.learned = { skills: full, procs: procsFor(null), condProcs: tmul(g) }; db.learned.res = residual(db.learned, null);

// ---- legality evidence shared by all builds of an elite spec: gaps, predecessors, step lengths ----
{
  const R = {}, inst = (id, dur) => id === SWAP || dur <= 50 || db.skills.get(id)?.proc === 1;
  for (const { r, M } of per) {
    const e = logEvidence(r.log_, inst, db), o = R[M.elite || M.prof] ||= {};
    for (const [id, T] of e.T) { if (db.skills.get(id)?.proc === 1) continue; const g = gaps(T), q = o[id] ||= { g: [], p: new Set(), s: [], n: 0 }; q.n += T.length; g.forEach((v, k) => { if (isFinite(v)) q.g[k] = Math.min(q.g[k] ?? Infinity, v); }); for (const p of e.pred.get(id)) if (p) q.p.add(p); for (const x of e.step.get(id) || []) q.s.push(x[0]); }
  }
  for (const e in R) for (const id in R[e]) { const q = R[e][id]; q.s.sort((a, b) => a - b); R[e][id] = { g: q.g.map(x => Math.round(x)), p: [...q.p], s: q.s.length ? Math.round(q.s[q.s.length >> 1]) : 0, n: q.n }; }
  fs.writeFileSync('data/rules.json', JSON.stringify(R));
}

// ---- pass 3: leave-one-out validation ----------------------------------------------------------
const rows = [];
const evalOne = (r, learned, un) => { const keep = db.learned; db.learned = learned; const M = replayModel(r, db), S = replay(r, M); db.learned = keep; const d = r.log_.dur / 1000; return { p: S.strike / d, c: S.cond / d, tot: (S.strike + S.cond) / d, S, M }; };
const LOO = process.argv.includes('--loo');
for (const { r, un, unl } of per) {
  const L = r.log_, d = L.dur / 1000, ug = un / d, a = evalOne(r, db.learned, un);
  let loo = null; if (LOO) { const sk = strikeFor(r.slug), cg = condFor(r.slug, 12); condTo(cg, sk); const l = { skills: sk, procs: procsFor(r.slug), condProcs: tmul(cg) }; l.res = residual(l, r.slug); loo = evalOne(r, l, un); }
  const real = L.dist.reduce((s, x) => s + x[2], 0) / d + L.minions.reduce((s, m) => s + m.dist.reduce((q, x) => q + x[2], 0), 0) / d;
  rows.push({ slug: r.slug, real: Math.round(real), in: Math.round(a.tot + ug), loo: loo && Math.round(loo.tot + ug), bg: Math.round(ug), rp: Math.round(L.dist.filter(x => CI[x[1]] === undefined).reduce((s, x) => s + x[2], 0) / d), sp: Math.round((loo || a).p), rc: Math.round(Object.values(condDmg(L)).reduce((a, b) => a + b, 0) / d), sc: Math.round((loo || a).c), unl: unl.sort((x, y) => y[2] - x[2]).slice(0, 6).map(x => [x[1], Math.round(x[2] / d)]) });
}
fs.writeFileSync('data/learned.json', JSON.stringify(db.learned)); fs.writeFileSync('data/validation.json', JSON.stringify(rows));
const err = (k) => { const e = rows.map(x => Math.abs(x[k] / x.real - 1)).sort((a, b) => a - b); return `median ${(e[e.length >> 1] * 100).toFixed(1)}%  p80 ${(e[Math.floor(e.length * .8)] * 100).toFixed(1)}%  worst ${(e.at(-1) * 100).toFixed(1)}%`; };
console.log('in-sample ', err('in')); if (LOO) console.log('leave-one-out', err('loo'));
