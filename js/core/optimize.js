// Rotation model on top of the simulator: palette, legality, scheduling, search.
import { compile, makeAction, RX } from './compile.js';
import { replayModel, replay } from './replay.js';
import { newState, clone, advance, begin, fireEvent, CONDS, CI, BOONS } from './sim.js';
import { fromBench } from './build.js';
import { contexts, logEvidence, gaps, envFrom, clean, SWAP } from './rules.js';

const KG = 6, a0 = (A, sk) => sk.sl === 'Weapon_1' && !!(sk.next || sk.prev);
const med = a => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
const isInst = db => (id, dur) => id === SWAP || dur <= 50 || db.skills.get(id)?.proc === 1;

/** Fits per-skill and per-condition factors so that replaying the log reproduces its damage. */
export function calibrate(rec, db, build) {
  const L = rec.log_, d = L.dur / 1000, cal = { k: {}, h: {}, c: {} }; let calC = null, bg = 0, M, S;
  const base = s => s.replace(/\s*\(.*?\)\s*/g, '').trim().toLowerCase();
  const want = {}, conds = [0, 0, 0, 0, 0]; let un = 0;
  for (let pass = 0; pass < 3; pass++) {
    M = replayModel(rec, db, { build, cal, calC, bg }); S = replay(rec, M);
    if (pass === 2) break;
    const byName = new Map(); for (const id of S.casts.keys()) { const n = db.skills.get(id)?.n; if (n && !byName.has(base(n))) byName.set(base(n), id); }
    const got = new Map(), trig = new Set(Object.values(M.trig).flat().filter(t => t.hit).map(t => base(t.name))); un = 0; conds.fill(0);
    const names = new Map(Object.values(M.trig).flat().filter(t => t.hit).map(t => [base(t.name), t.name])); let procSim = 0, procReal = 0;
    for (const [id, name, dmg, , , , mn] of L.dist.concat(...L.minions.map(m => m.dist.map(x => [CI[x[1]] < 5 ? 0 : -1, x[1], x[2], 0, 0, 0, m.n])))) {
      if (CI[name] < 5) { conds[CI[name]] += dmg; continue; }
      const to = id === -1 ? (mn?.startsWith('Illusionary ') ? byName.get('phantasmal ' + mn.slice(12).toLowerCase()) : undefined) : S.casts.has(id) ? id : byName.get(base(name));
      if (to !== undefined && M.act[M.idx.get(to)]) got.set(to, (got.get(to) || 0) + dmg); else if (trig.has(base(name)) && S.by.get(names.get(base(name)))) procReal += dmg; else un += dmg;
    }
    for (const t of new Set(names.values())) procSim += S.by.get(t) || 0; un += procReal - procSim;
    for (const id of S.casts.keys()) { const A = M.act[M.idx.get(id)]; if (!A) continue; const g = got.get(id) || 0, s = S.by.get(id) || 0; if (s > 0) { cal.k[id] = A.K * g / s; cal.h[id] = A.h; } else if (g > 0) { cal.k[id] = 1; cal.h[id] = 1; } }
    const all = L.dist.reduce((s, x) => s + x[2], 0); const old = M.calC || [1, 1, 1, 1, 1]; let miss = 0; calC = conds.map((w, c) => { const s = S.by.get(CONDS[c]) || 0; if (s <= 0) { miss += w; return 1; } const f = old[c] * w / s; const top = w > all * 0.08 ? 2 : 1; /* a small unexplained condition is steady background, not a bonus for every new source */ if (f > top) miss += w * (1 - top / f); return Math.max(0.2, Math.min(top, f)); });
    bg = Math.max(0, (un + miss) / d);
  }
  const sim = (S.strike + S.cond) / d, real = L.dist.reduce((s, x) => s + x[2], 0) / d + L.minions.reduce((s, m) => s + m.dist.reduce((q, x) => q + x[2], 0), 0) / d;
  return { cal, calC, bg, sim, real };
}

/** Everything the search needs for one build. `rec` (benchmark with log) is optional. */
export function makePlan(build, db, opt = {}) {
  const rec = opt.rec?.log_ ? opt.rec : null, L = rec?.log_, inst = isInst(db), C = opt.C || (rec ? calibrate(rec, db, rec.edit) : null); // always calibrated on the build that was logged, never on the edited one
  const rb = rec ? rec.edit || fromBench(rec, db.gear) : null, RXc = rb ? contexts(rb, db) : null, gone = sk => { if (!rb) return false; if (/^(Heal|Utility|Elite)$/.test(sk.sl || '') && rb.skills.includes(sk.id) && !build.skills.includes(sk.id)) return true; const a = RXc.of(sk), b = X.of(sk); return !!(a.sets && a.equipped && !b.equipped); };
  const env = { ...(L ? envFrom(L) : {}), ...(opt.env || {}) };
  const M = compile(build, db, { env, assumeAll: !!L, bg: C?.bg || 0, calC: C?.calC }), X = contexts(build, db), ev = L ? logEvidence(L, inst, db) : null, rules = db.rules?.[M.elite || M.prof] || db.rules?.[M.prof] || {};
  const P = { M, X, build, rec, C, acts: [], byId: new Map(), notes: [], hp: opt.hp || 4e6, horizon: opt.horizon || 0, noFill: false };
  const alac = M.env.boons.Alacrity >= 0.5 ? 0.8 : 1;
  const add = (sk, src) => {
    if (P.byId.has(sk.id)) return; const A = makeAction(M, db, sk, C?.cal), c = X.of(sk), own = ev?.T.get(sk.id), st = ev?.step.get(sk.id), pool = rules[sk.id];
    let step, dur; if (st) { step = med(st.map(x => x[0])); dur = med(st.map(x => x[1])); step = Math.min(step, Math.max(dur, A.full || dur) + 80); } else if (own) { step = 0; dur = 0; } else { dur = A.min || A.full; step = A.timing === 'none' ? (sk.ct || (sk.ct === undefined && !/^(Shout|Stance|Trigger)$/.test((sk.cat || [])[0]) && !c.open && !c.exit && !/^(Detonate|Stow|Deactivate|Release)/.test(sk.n)) ? 600 : 0) : Math.max(A.min, Math.min(A.full, A.min + 80)); if (pool?.s !== undefined) { step = pool.s; dur = Math.min(dur || step, step); } }
    const api = A.cd > 0 ? A.cd * alac + (step || 0) * 0.5 : 0, g = new Float64Array(KG).fill(0); let src2 = 'api';
    const og = own && own.length > 1 ? gaps(own, KG) : null, pg = pool?.g;
    for (let k = 0; k < KG; k++) {
      let v = 0;
      if (A.ammo) { const batch = Math.floor((k + 1) / A.ammo), left = k + 1 - A.ammo; v = left >= 0 ? (left + 1) * A.ammoCd * alac - (A.ammo > 1 ? 0 : 0) : (k + 1) * Math.max(A.cd * alac, step); void batch; } else v = api * (k + 1);
      if (og && isFinite(og[k]) && (v === 0 || og[k] < v)) { if (v === 0 || og[k] > 0) { v = og[k]; src2 = 'log'; } } else if (!og && pg && pg[k] && (v === 0 || pg[k] < v)) { v = pg[k]; src2 = 'log'; }
      if (own && own.length === 1 && v === 0 && !(A.cd > 0) && !c.prev && sk.sl !== 'Weapon_1') v = 1e9; // seen once, reason unknown: do not repeat it
      g[k] = v;
    }
    const known = c.swap || c.toAtt || (c.sets && c.equipped) || c.ov;
    let pred = null; if (!known || c.ovLoose) { pred = own ? new Set(ev.pred.get(sk.id)) : pool?.p ? new Set(pool.p) : null; }
    const n = own?.length || 0, trust = !own || a0(A, sk) || A.cd >= 3000 || A.ini > 0 || c.swap || c.toAtt;
    // stealth attacks, ambushes and drawn artifacts depend on something the log shows but the simulator does not track
    const granted = own && ((sk.cat || []).some(x => /StealthAttack|Ambush/.test(x)) || /^(Offensive|Defensive|Support\w*) Artifact/.test(sk.d || ''));
    const a = { i: M.act.length, cap: granted ? n + Math.floor(n * 0.1) : trust ? Infinity : n + Math.max(1, Math.ceil(n * 0.15)), own: n, needs: null, wl: 0, id: sk.id, n: sk.n, A, c, step: Math.round(step), dur: Math.round(dur), inst: step <= 50, gap: g, pred, src, cdSrc: src2, need: -1, slack: 0, xp: null, first: own ? own[0] : 0 };
    if (/^Dodge$/.test(sk.n)) a.pred = null;
    M.act.push(A); P.acts.push(a); P.byId.set(sk.id, a);
  };
  if (L) for (const c of clean(L.casts, db)) { const id = c[1]; if (id === SWAP) { add({ id: SWAP, n: 'Weapon Swap' }, 'log'); continue; } const sk = db.skills.get(id); if (sk && !(sk.proc === 1) && !gone(sk)) add(sk, 'log'); }
  // skills the build has access to but the log never used
  const want = new Set(build.skills || []), prof = db.profs.find ? db.profs.find(p => p.n === build.prof) : db.profs[build.prof];
  const specs = new Set(build.specs.map(s => s.id)), slotKey = s => [s.wt, s.sl, s.dw || '', s.at || '', s.a2 || ''].join('|'), haveSlot = new Set(), haveName = new Set();
  for (const a of P.acts) { const s = a.A.sk; if (!s) continue; if (s.wt && s.wt !== 'None') haveSlot.add(slotKey(s)); haveName.add(s.n); }
  const primary = new Set(); for (const w of new Set(build.weapons.flat())) for (const x of prof?.w?.[w]?.sk || []) { let s = db.skills.get(x[0]); while (s && !primary.has(s.id)) { primary.add(s.id); s = /^Weapon_1$/.test(s.sl) ? db.skills.get(s.next) : null; } }
  const seen = db.rules?.[M.elite];
  // profession mechanics: an elite spec's version of a slot replaces the core one
  const badF = new Set(), el = build.specs.map(s => db.specs.get(s.id)).find(s => s?.el), slots = new Map();
  for (const s of db.skills.values()) if (s.pr === build.prof && /^Profession_/.test(s.sl || '')) { const k = s.sl + (s.at || ''); (slots.get(k) || slots.set(k, []).get(k)).push(s); }
  for (const g of slots.values()) { const e = el ? g.filter(s => s.sp === el.id) : []; for (const s of g) if ((s.sp && s.sp !== el?.id) || (!s.sp && e.length)) badF.add(s.id); }
  if (opt.extra !== false) for (const s of db.skills.values()) {
    if (P.byId.has(s.id) || haveName.has(s.n) || s.pr !== build.prof || (s.sp && !specs.has(s.sp) && !(s.wt && s.wt !== 'None')) || s.land === 0 || badF.has(s.id) || (s.wt === 'Spear' && !s.land) || (seen && !seen[s.id] && /^(Profession_|Downed_|Transform)/.test(s.sl || '')) || s.sub || (s.a2 && M.elite !== 'Weaver') || !(s.f || s.w || s.bun || s.tra)) continue;
    const c = X.of(s); let ok = false;
    if (c.sets) ok = c.equipped && primary.has(s.id) && s.ct !== undefined && !haveSlot.has(slotKey(s));
    else if (want.has(s.id)) ok = true;
    else if (c.ov) ok = !L && [...P.acts].some(a => a.c.open && c.ov.has(a.c.open)) || [...want].some(id => c.ov.has(db.skills.get(id)?.n));
    else if (/^Profession_/.test(s.sl || '')) ok = !L;
    if (ok) { add(s, 'db'); haveName.add(s.n); }
  }
  if (!P.byId.has(SWAP) && X.W.length > 1) add({ id: SWAP, n: 'Weapon Swap' }, 'db');
  if (ev) { // "x always follows p": ambushes, flips, procs of a dodge
    const all = [...ev.T.entries()].filter(([id]) => P.byId.has(id));
    for (const a of P.acts) { const T = ev.T.get(a.id); if (!T || T.length < 3 || a.c.swap || a.c.toAtt || a0(a.A, a.A.sk || {}) || (a.A.cd >= 5000 && !a.need)) continue; let best = null;
      for (const [pid, Q] of all) { if (pid === a.id) continue; let mx = 0, j = 0, ok = true; for (let i = 0; i < T.length && ok; i++) { let q = -1e12; while (j < Q.length && Q[j] <= T[i]) q = Q[j++]; if (q < 0 && q < (i ? T[i - 1] : -1e9)) ok = false; else mx = Math.max(mx, T[i] - q); } if (ok && mx <= 2500 && Q.length <= T.length * 1.5 && (!best || mx < best[1])) best = [pid, mx]; }
      if (best) a.needs = [P.acts.indexOf(P.byId.get(best[0])), best[1] * 1.25 + 80]; }
  }
  const sw = P.byId.get(SWAP); if (sw) { sw.inst = true; sw.step = 0; const mn = (M.swapMul ? 5000 : 9000); if (!(sw.gap[0] > 0)) for (let k = 0; k < KG; k++) sw.gap[k] = mn * (k + 1); }
  // names that open an overlay, and requirement links to a parent (flip skills)
  const flipOf = new Map(); for (const a of P.acts) { const s = db.skills.get(a.id); if (s?.flip && P.byId.has(s.flip) && s.flip !== a.id) flipOf.set(s.flip, a); }
  for (const [id, p] of flipOf) { const a = P.byId.get(id); if (!a.c.prev && !flipOf.has(p.id)) a.need = P.acts.indexOf(p); }
  if (ev) for (const a of P.acts) if (a.need >= 0) { const o = ev.T.get(a.id) || [], q = ev.T.get(P.acts[a.need].id) || []; let lastP = -1e9, bad = 0; for (let i = 0; i < o.length; i++) if (!q.some(t => t <= o[i] && t > (i ? o[i - 1] : -1e9))) bad++; if (bad > Math.max(1, o.length * 0.2)) a.need = -1; void lastP; }
  // resource envelopes: initiative and energy
  P.cost = null; const field = M.prof === 'Thief' ? 'ini' : M.prof === 'Revenant' ? 'cost' : null;
  if (field) { const max = field === 'ini' ? (M.maxInit || 12) : 100, ini = field === 'ini' ? max : 50; let regen = field === 'ini' ? 1.6 : 5, cap = max, st0 = ini;
    if (L) { // refunds are not modelled, so fit the smallest token bucket that affords the logged casts
      const cs = L.casts.map(c => [Math.max(0, c[0]) / 1000, db.skills.get(c[1])?.[field] || 0]).filter(c => c[1]); let sp = 0; for (const c of cs) sp += c[1];
      regen = Math.max(field === 'ini' ? 1 : 0.2, (sp - ini) / (L.dur / 1000)); let r = 0, low = 0, tl = 0; for (const [t, c] of cs) { r = Math.min(0, r + (t - tl) * regen) - c; tl = t; low = Math.min(low, r); } cap = Math.max(max, -low); st0 = cap; }
    P.cost = { max: cap, init: st0, regen }; for (const a of P.acts) a.cost = db.skills.get(a.id)?.[field] || 0; }
  M.finish(); P.nA = P.acts.length; P.actIx = P.acts.map(a => a.i);
  // starting weapon set, attunement and overlay
  P.start = L ? L.casts[0][0] : -500; P.ws0 = 0; P.att0 = ['Fire', 'Fire'];
  P.ov0 = null;
  if (L) {
    P.seq0 = fromLog(P, L, inst, db);
    if (M.prof === 'Elementalist') { const sq = []; for (const x of P.seq0) { const a = P.acts[x[0]]; if (a.c.toAtt) break; if (a.c.att) sq.push(a.c.att); } if (sq.length) P.att0 = [sq[0], sq.find(x => x !== sq[0]) || sq[0]]; }
    for (const x of P.seq0) { const c = P.acts[x[0]].c; if (c.open || c.swap || c.sets) break; if (c.ov) { P.ov0 = [...c.ov][0]; break; } }
    // try both starting weapon sets, then relax rules the log itself keeps breaking
    const audit = () => { const Z = { S: { ws: P.ws0, a1: P.att0[0], a2: P.att0[1] }, ov: P.ov0, lastId: null, lastUse: new Float64Array(P.nA).fill(-1e12) }; let bad = 0; const B = new Map(); P.seq0.forEach((it, i) => { const a = P.acts[it[0]], c = a.c, ok = allowed(P, Z, it[0]); if (!ok) { bad++; } const e = B.get(it[0]) || B.set(it[0], [0, 0, new Set()]).get(it[0]); e[1]++; if (!ok) { e[0]++; e[2].add(Z.lastId); } move(P, Z, a, it); Z.lastUse[it[0]] = i; if (!ok) { if (c.ov && !c.exit) Z.ov = [...c.ov][0]; else if (c.sets && c.equipped && !c.ws[Z.S.ws]) Z.S.ws = c.ws.indexOf(true); } }); return [bad, B]; };
    if (X.W.length > 1) { P.ws0 = 0; const a = audit()[0]; P.ws0 = 1; if (audit()[0] >= a) P.ws0 = 0; }
    for (const [x, [bad, n, last]] of audit()[1]) if (bad) { const a = P.acts[x]; a.slack = bad > n * 0.5 ? Math.max(bad, Math.ceil(n * 1.15)) : bad; a.xp = last; }
  }
  P.M.startAtt = P.att0[0];
  // The logged rotation was really played, so any rule that still rejects part of it is too strict: relax it.
  P.Tlog = L ? L.dur / 1000 : 0;
  if (L && opt.relax !== false) for (let n = 0; n < 400; n++) {
    const d = {}; play(P, P.seq0, { first: d, fill: false }); if (d.x === undefined) break; const a = P.acts[d.x], c = a.c; P.relaxed = n + 1;
    if (d.why === 'cd') { for (let k = 0; k < KG; k++) a.gap[k] = Math.max(0, Math.min(a.gap[k], a.gap[k] - (d.late - (ctxAct(a) ? WAITC : WAIT)) - 50)); if (P.cost && a.cost) P.cost.max += 0.5, P.cost.init += 0.5; }
    else if (a.cap <= a.own) a.cap++; else { a.slack++; (a.xp ||= new Set()).add(d.last); }
    void c;
  }
  return P;
}
/** Sequence item: [act index, step ms, animation ms, fraction, offset (instants) | -1] */
function fromLog(P, L, inst, db) {
  const o = [], ix = new Map(P.acts.map((a, i) => [a.id, i])); let cur = null, curT = 0;
  const C = clean(L.casts, db);
  for (let i = 0; i < C.length; i++) {
    const [t, id, dur, cut] = C[i], a = ix.get(id); if (a === undefined) continue; const A = P.acts[a].A;
    if (inst(id, dur)) { o.push([a, 0, dur, 1, cur ? Math.max(0, t - curT) : -1]); continue; }
    let n = i + 1; while (n < C.length && inst(C[n][1], C[n][2])) n++;
    const frac = cut && dur < A.min * 0.92 ? dur / Math.max(1, A.full) : 1; o.push([a, n < C.length ? Math.max(0, C[n][0] - t) : Math.max(dur, 1), dur, frac, -1]); cur = 1; curT = t;
  }
  return o;
}

// ---------- scheduler state ----------
function move(P, Z, a, it) {
  const c = a.c, S = Z.S;
  if (c.swap) { if (Z.ov) Z.ov = null; else S.ws = P.X.W.length > 1 ? 1 - S.ws : 0; }
  else if (c.toAtt) { S.a2 = c.toAtt[1] || S.a1; S.a1 = c.toAtt[0]; }
  else if (c.open) Z.ov = c.open; else if (c.exit) Z.ov = null; else if (c.sets && c.equipped && !c.ov) Z.ov = null;
  if (it && !(it[4] >= 0 || a.inst)) Z.lastId = a.id;
}
export function start(P) {
  const S = newState(P.M); S.ws = P.ws0; S.a1 = P.att0[0]; S.a2 = P.att0[1]; S.hpT = P.hp;
  S.t = 0; return { S, tn: P.start + 3000, tc: P.start + 3000, last: -1, lastId: null, ov: P.ov0, cnt: new Int32Array(P.nA), vio: new Int32Array(P.nA), use: new Float64Array(P.nA * KG).fill(-1e12), lastUse: new Float64Array(P.nA).fill(-1e12), res: P.cost?.init || 0, resT: 3000, out: null, dropped: 0, kill: 0 };
}
export const fork = Z => ({ ...Z, S: clone(Z.S), cnt: Z.cnt.slice(), vio: Z.vio.slice(), use: Z.use.slice(), lastUse: Z.lastUse.slice(), out: Z.out ? Z.out.slice() : null });

/** Context check, ignoring time. */
export function allowed(P, Z, x) {
  const a = P.acts[x];
  if (Z.cnt && Z.cnt[x] >= a.cap) return false;
  // The recorded player broke some rules now and then (queued casts, precasts): that often is fine, more often is not.
  return lawful(P, Z, x) || (a.slack > 0 && !!Z.vio && Z.vio[x] < a.slack && a.xp.has(Z.lastId));
}
function lawful(P, Z, x) {
  const a = P.acts[x], c = a.c, S = Z.S;
  if (a.needs && Z.cnt && !(Z.lastUse[a.needs[0]] > Z.lastUse[x] && Z.tn - Z.lastUse[a.needs[0]] <= a.needs[1])) return false;
  if (c.toAtt) { if (c.toAtt[1]) { if (S.a1 === c.toAtt[0] && S.a2 === c.toAtt[1]) return false; } else if (S.a1 === c.toAtt[0] && P.M.elite !== 'Weaver') return false; }
  if (c.sets && c.equipped && !c.ws[S.ws]) return false;
  if (c.att && a.src === 'db') { if (P.M.elite === 'Weaver') { if (c.dual ? !((S.a1 === c.att && S.a2 === c.dual) || (S.a2 === c.att && S.a1 === c.dual)) : c.off ? S.a2 !== c.att : S.a1 !== c.att) return false; } else if (S.a1 !== c.att) return false; }
  else if (c.att && S.a1 !== c.att && (P.M.elite !== 'Weaver' || S.a2 !== c.att)) return false;
  if (c.ov && !c.ov.has(Z.ov)) return false;
  if (c.sets && c.equipped && !c.ov && Z.ov && P.M.prof !== 'Engineer') return false; // weapon bars are hidden inside a shroud or forge
  if (c.prev && Z.lastId !== c.prev) return false;
  if (a.src === 'db' && Z.lastId === a.id && P.byId.has(a.A.sk?.next)) return false;
  if (a.pred && !a.pred.has(Z.lastId)) return false;
  if (a.need >= 0 && !(Z.lastUse[a.need] > Z.lastUse[x])) return false;
  return true;
}
/** Earliest start (ms) permitted by recharge evidence and resources. */
export function readyAt(P, Z, x) {
  const a = P.acts[x], b = x * KG; let t = 0; for (let k = 0; k < KG && k < Z.cnt[x]; k++) if (a.gap[k] > 0) { const q = Z.use[b + k] + a.gap[k] - 45; if (q > t) t = q; }
  if (P.cost && a.cost > 0) { const at = Math.max(Z.tn, t), have = Math.min(P.cost.max, Z.res + (at - Z.resT) / 1000 * P.cost.regen); if (have < a.cost - 0.01) t = Math.max(t, at + (a.cost - have) / P.cost.regen * 1000); }
  return t;
}
export function apply(P, Z, item, at) {
  const [x, step, dur, frac, off] = item, a = P.acts[x], M = P.M, S = Z.S, c = a.c, isI = off >= 0 || a.inst;
  let t = isI ? Math.max(S.t, Math.min(Z.tn, off >= 0 ? Z.tc + off : Z.tn), at) : Math.max(Z.tn, at);
  run(P, Z, t); if (Z.kill) return t;
  if (a.slack > 0 && !lawful(P, Z, x)) Z.vio[x]++;
  const b = x * KG; for (let k = KG - 1; k > 0; k--) Z.use[b + k] = Z.use[b + k - 1]; Z.use[b] = t; Z.lastUse[x] = t; Z.cnt[x]++;
  if (P.cost) { Z.res = Math.min(P.cost.max, Z.res + Math.max(0, t - Z.resT) / 1000 * P.cost.regen) - (a.cost || 0); Z.resT = t; }
  move(P, Z, a, null);
  if (c.swap) fireEvent(M, S, 'swap'); else { if (c.toAtt) fireEvent(M, S, 'att:' + S.a1); else if (c.open || c.exit) fireEvent(M, S, 'swap'); begin(M, S, a.i, dur, frac); }
  if (Z.out) Z.out.push([t - 3000, x, isI ? 0 : dur, isI ? 0 : step]);
  if (isI) { if (t > Z.tn) Z.tn = t; } else { Z.tc = t; Z.tn = t + step; Z.lastId = a.id; }
  return t;
}
/** Advance, noting the moment the target dies (or the horizon is reached). */
function run(P, Z, t) {
  const S = Z.S, M = P.M, end = P.horizon ? P.horizon * 1000 + 3000 : Infinity, tt = Math.min(t, end);
  if (!P.horizon) { while (S.t < tt) { const n = Math.min(tt, (Math.floor(S.t / 1000) + 1) * 1000), d0 = S.strike + S.cond, t0 = S.t; advance(M, S, n); S.hpT = P.hp - (S.strike + S.cond); if (S.hpT <= 0) { const d1 = S.strike + S.cond; Z.kill = t0 + (n - t0) * Math.min(1, Math.max(0, P.hp - d0) / Math.max(1, d1 - d0)); return; } } advance(M, S, tt); }
  else { while (S.t < tt) { const n = Math.min(tt, (Math.floor(S.t / 1000) + 1) * 1000); advance(M, S, n); S.hpT = P.hp * Math.max(0.01, 1 - (S.t - 3000) / (end - 3000)); } advance(M, S, tt); if (t >= end) Z.kill = end; }
}
const WAIT = 700, WAITC = 4000, ctxAct = a => a.c.swap || a.c.toAtt || a.c.open || a.c.exit;
/** Plays a sequence; illegal casts are dropped, short recharges are waited for. */
export function play(P, seq, o = {}) {
  let Z = o.from ? fork(o.from) : start(P); if (o.detail) { Z.out = []; Z.S.by = new Map(); Z.S.ser = []; }
  if (o.ser && !Z.S.ser) Z.S.ser = [];
  const strict = o.strict !== false, kept = o.kept;
  for (let i = o.at || 0; i < (o.stop ?? seq.length) && !Z.kill; i++) {
    if (o.snaps && i % 8 === 0) o.snaps[i >> 3] = fork(Z);
    const it = seq[i]; let at = 0;
    if (strict) { if (!allowed(P, Z, it[0])) { Z.dropped++; if (o.first && o.first.x === undefined) Object.assign(o.first, { x: it[0], why: 'ctx', last: Z.lastId }); continue; } at = readyAt(P, Z, it[0]); const isI = it[4] >= 0 || P.acts[it[0]].inst; if (at > Z.tn + (ctxAct(P.acts[it[0]]) ? WAITC : WAIT)) { Z.dropped++; if (o.first && o.first.x === undefined) Object.assign(o.first, { x: it[0], why: 'cd', late: at - Z.tn }); continue; } if (isI && at > Z.tn) { /* fires late */ } }
    if (kept) kept.push(it); apply(P, Z, it, at);
  }
  if (o.stop !== undefined) return Z;
  if (!Z.kill && o.fill !== false) fill(P, Z, kept);
  if (!Z.kill) { run(P, Z, Math.max(Z.tn, Z.S.t)); if (!Z.kill) Z.kill = Math.max(Z.S.t, 3001); }
  return Z;
}
/** Greedy filler for the tail of a fight. */
function fill(P, Z, kept) {
  for (let n = 0; n < 400 && !Z.kill; n++) {
    let best = -1, bv = -1, bt = 0;
    for (let x = 0; x < P.nA; x++) { const a = P.acts[x]; if (a.inst || a.step < 60) continue; if (!allowed(P, Z, x)) continue; const at = readyAt(P, Z, x), w = Math.max(0, at - Z.tn); if (w > 400) continue; const v = a.val / (a.step + w); if (v > bv) { bv = v; best = x; bt = at; } }
    if (best < 0) { const sw = P.acts.findIndex(a => a.c.swap); if (sw >= 0 && readyAt(P, Z, sw) <= Z.tn + 1000 && allowed(P, Z, sw)) { const it = item(P, sw); kept?.push(it); apply(P, Z, it, readyAt(P, Z, sw)); continue; } Z.tn += 250; if (Z.tn > 3000 + 6e5) return; run(P, Z, Z.tn); continue; }
    const it = item(P, best); kept?.push(it); apply(P, Z, it, bt);
  }
}
export const item = (P, x) => { const a = P.acts[x]; return a.inst ? [x, 0, a.dur, 1, -1] : [x, a.step, a.dur, 1, -1]; };

/** Sequences travel between threads and into storage keyed by skill id. */
export const pack = (P, seq) => seq.map(x => [P.acts[x[0]].id, x[1], x[2], x[3], x[4]]);
export function unpack(P, list) { const ix = new Map(P.acts.map((a, i) => [a.id, i])); return list.filter(x => ix.has(x[0])).map(x => [ix.get(x[0]), x[1], x[2], x[3], x[4]]); }

// ---------- objectives ----------
export const METRICS = {
  dps: { n: 'DPS', u: '' }, burst: { n: 'Burst', u: '' }, cdps: { n: 'Condition DPS', u: '' }, bb: { n: 'Breakbar damage', u: '/min' }, hps: { n: 'Healing', u: '/s' }, barrier: { n: 'Barrier', u: '/s' }, cleanse: { n: 'Cleanses', u: '/min' }, boons: { n: 'Boon output', u: ' s/s' },
};
export function metrics(P, Z, win = 10) {
  const S = Z.S, T = Math.max(0.5, (Z.kill - 3000) / 1000), tot = Math.min(P.horizon ? Infinity : P.hp, S.strike + S.cond);
  const m = { time: T, dps: tot / T, cdps: S.cond / (S.strike + S.cond || 1) * tot / T, hps: S.heal / T, barrier: S.barrier / T, cleanse: S.cleanse / T * 60, bb: S.bb / T * 60, boons: 0, burst: 0 };
  let b = 0; for (let i = 0; i < BOONS.length; i++) b += S.boon[i] / (i === 0 ? 10 : 1); m.boons = b / T;
  if (S.ser) { const r = S.ser; for (let i = 3; i + 0 < r.length; i++) { const j = Math.min(r.length - 1, i + win - 1), v = (r[j] - (i ? r[i - 1] : 0)) / win; if (v > m.burst) m.burst = v; } }
  return m;
}
export function scorer(P, w, ref, win = 10) { const ks = Object.keys(w).filter(k => w[k] > 0), W = ks.reduce((s, k) => s + w[k], 0) || 1, needSer = !!w.burst; const f = Z => { const m = metrics(P, Z, win), pen = 1 - neglect(P, Z, m.time); let s = 0; for (const k of ks) s += w[k] * m[k] / Math.max(ref[k], REF[k]); return s / W * pen; }; f.ser = needSer; return f; }
const REF = { dps: 1000, burst: 1000, cdps: 1000, bb: 30, hps: 50, barrier: 50, cleanse: 1, boons: 0.2 };

/** Benchmark players cast some skills for effects the simulator does not see (phantasms, adrenaline, shatters).
 *  Skipping them must not look like free time, so each missing cast is charged the time it would have taken. */
export function neglect(P, Z, T) { let x = 0; for (let i = 0; i < P.nA; i++) { const w = P.acts[i].wl; if (w > 0) { const miss = P.acts[i].own * Math.min(1, T / P.Tlog) - Math.min(1, P.acts[i].own * 0.15) - Z.cnt[i]; if (miss > 0) x += miss * w; } } return Math.min(0.9, x / (T * 1000)); }
/** Static value estimate of one cast (used by the filler and for proposal weights). */
export function valueActs(P) {
  const M = P.M; for (const a of P.acts) { const Z = start(P); Z.S.t = 3000; Z.S.hpT = P.hp * 0.6; begin(M, Z.S, a.i, a.dur, 1); const hz = P.horizon, k = P.hp; advance(M, Z.S, 40000); const bg = M.bg * 40; a.val = Math.max(0, Z.S.strike + Z.S.cond - bg); void hz; void k; }
  const avg = P.C ? P.C.real / 1000 : 30; for (const a of P.acts) if (a.own > 0 && !a.c.swap && a.val < avg * 0.45 * Math.max(a.step, 1)) a.wl = Math.max(200, a.step * 1.15); else if (a.own > 0 && a.inst && a.val < 2000) a.wl = 200;
  for (const a of P.acts) if (a.wl && !a.A.isWeapon) a.wl += 0.02 * (P.Tlog || 90) * 1000 / a.own; // utilities, elites and profession skills carry buffs
}

// ---------- search ----------
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/** Simulated annealing over cast sequences, re-simulating only from the first changed cast. */
export class Annealer {
  constructor(P, seq, weights, o = {}) {
    this.P = P; this.r = rng(o.seed || 1); this.win = o.win || 10; this.T0 = o.T0 ?? 0.004; this.n = 0; if (P.acts[0]?.val === undefined) valueActs(P);
    const Z = play(P, seq, { ser: true, kept: this.cur = [] }); this.ref = o.ref || metrics(P, Z, this.win); this.sc = scorer(P, weights, this.ref, this.win);
    this.load(this.cur); this.best = this.cur.slice(); this.bestS = this.curS;
  }
  load(seq) { this.snaps = []; const k = []; const Z = play(this.P, seq, { snaps: this.snaps, kept: k, ser: this.sc.ser }); this.cur = k; if (k.length !== seq.length) { this.snaps = []; play(this.P, k, { snaps: this.snaps, ser: this.sc.ser }); } this.curS = this.sc(Z); }
  /** A cast that is legal in state Z, favouring valuable ones. */
  pick(Z) {
    const P = this.P, w = this.w ||= new Float64Array(P.nA); let c = 0;
    for (let x = 0; x < P.nA; x++) { let v = 0; if (allowed(P, Z, x)) { const wait = readyAt(P, Z, x) - Z.tn; if (wait <= WAIT) { const a = P.acts[x]; v = a.inst ? 0.6 : 0.3 + Math.sqrt(a.val / (a.step + Math.max(0, wait) + 1)) / 3; } } c += v; w[x] = c; }
    if (c <= 0) return -1; const q = this.r() * c; let i = 0; while (w[i] < q) i++; return i;
  }
  /** One random edit: [new sequence, first changed index, state just before it | null] */
  propose() {
    const r = this.r, s = this.cur, n = s.length, i = Math.floor(r() * n), k = r(), P = this.P; let o, at = i;
    if (k < 0.45) { // insert or replace, looking at what is castable there
      const b = Math.min(i >> 3, this.snaps.length - 1), Z = play(P, s, { from: this.snaps[b], at: b << 3, stop: i, ser: this.sc.ser }); if (Z.kill) return null;
      const x = this.pick(Z); if (x < 0) return null; o = s.slice(); const del = k < 0.18 ? 0 : k < 0.36 ? 1 : 2; if (del && (x === s[i][0] || ctxAct(P.acts[s[i][0]]))) return null; o.splice(i, del, item(P, x)); return [o, i, Z];
    }
    if (k < 0.55) { if (ctxAct(P.acts[s[i][0]]) && r() < 0.8) return null; o = s.slice(); o.splice(i, 1); }
    else if (k < 0.68) { const j = Math.min(n - 1, i + 1 + Math.floor(r() * 3)); if (i === j) return null; o = s.slice(); [o[i], o[j]] = [o[j], o[i]]; }
    else if (k < 0.84) { const j = Math.max(0, Math.min(n - 1, i + Math.floor((r() - 0.5) * 24))); if (i === j) return null; o = s.slice(); const [x] = o.splice(i, 1); o.splice(j, 0, x); at = Math.min(i, j); }
    else if (k < 0.92) { const len = 2 + Math.floor(r() * 8), j = Math.floor(r() * Math.max(1, n - len)); o = s.slice(); o.splice(i, r() < 0.6 ? len : 0, ...s.slice(j, j + len)); }
    else { const it = s[i], a = P.acts[it[0]]; o = s.slice(); if (a.inst || it[4] >= 0) o[i] = [it[0], it[1], it[2], it[3], r() < 0.5 ? -1 : Math.floor(r() * 400)]; else { if (it[1] === a.step && it[3] === 1) return null; o[i] = [it[0], a.step, a.dur, 1, -1]; } }
    return [o, at, null];
  }
  /** Run for `ms` milliseconds. `prog` (0..1) sets the temperature. */
  step(ms, prog = 0.5) {
    const end = Date.now() + ms, P = this.P, T = this.T0 * (1 - Math.min(0.99, prog)) ** 1.5;
    while (Date.now() < end) for (let q = 0; q < 8; q++) {
      const p = this.propose(); if (!p) continue; const [o, at, Zp] = p, b = Math.min(at >> 3, this.snaps.length - 1), kept = []; if (b < 0) continue;
      const Z = Zp ? play(P, o, { from: Zp, at, kept, ser: this.sc.ser }) : play(P, o, { from: this.snaps[b], at: b << 3, kept, ser: this.sc.ser }), v = this.sc(Z); this.n++;
      if (v >= this.curS || (T > 0 && this.r() < Math.exp((v - this.curS) / (T * 0.25 + 1e-9)))) { this.load(o.slice(0, Zp ? at : b << 3).concat(kept)); if (this.curS > this.bestS + 1e-7) { this.bestS = this.curS; this.best = this.cur.slice(); } }
    }
    return this.bestS;
  }
  restart() { this.load(this.best); }
}
/** Beam search from an empty rotation. Used when there is no benchmark to start from. */
export function* beam(P, weights, { width = 30, win = 10, bucket = 600 } = {}) {
  if (P.acts[0]?.val === undefined) valueActs(P); const M = P.M;
  const pend = Z => { const S = Z.S, cd = M.sets[0].base[5] + M.env.might * M.mightCd; let v = 0; for (let c = 0; c < 5; c++) { let n = 0; for (let i = 0; i < 128; i++) n += S.ring[c * 128 + i]; if (n) v += n * ([22, 131, 33.5, 31.8, 18.25][c] + [0.06, 0.155, 0.06, 0.09, 0.05][c] * cd) * M.env.vulnMul * (M.calC?.[c] || 1); } const o = M._o; for (let i = 0; i < S.pT.length; i++) v += S.pC[i] * 3.2e3; void o; return v; };
  const wB = (weights.dps || 0) + (weights.burst || 0) + (weights.cdps || 0), val = Z => { const S = Z.S, T = Math.max(1, (Z.tn - 3000) / 1000); let v = wB * (S.strike + S.cond + pend(Z) * 0.9) / 3e4; v += (weights.bb || 0) * S.bb / 20 + (weights.hps || 0) * S.heal / 1000 + (weights.barrier || 0) * S.barrier / 1000 + (weights.cleanse || 0) * S.cleanse / 0.2; let b = 0; if (weights.boons) for (let i = 0; i < BOONS.length; i++) b += S.boon[i] / (i ? 1 : 10); return (v + (weights.boons || 0) * b) - (T * 1.0); };
  const Q = new Map(), z0 = start(P); z0.tn = z0.tc = 3000; z0.S.t = 0; Q.set(0, [{ Z: z0, seq: null, v: 0 }]); let done = null, dV = -1;
  for (let k = 0, idle = 0; k < 4000 && idle < 60; k++) {
    let L = Q.get(k); Q.delete(k); if (!L) { idle++; continue; } idle = 0; L.sort((a, b) => b.v - a.v); const kept = [], cnt = new Map(); for (const n of L) { const c = cnt.get(n.Z.lastId) || 0; if (c >= Math.max(3, width / 5)) continue; cnt.set(n.Z.lastId, c + 1); kept.push(n); if (kept.length >= width) break; }
    for (const n of kept) for (let x = 0; x < P.nA; x++) {
      const a = P.acts[x]; if (!allowed(P, n.Z, x)) continue; const at = readyAt(P, n.Z, x); if (at > n.Z.tn + 300) continue; if (a.inst && (a.gap[0] <= 0 || n.lastX === x)) continue;
      const Z = fork(n.Z), it = item(P, x); apply(P, Z, it, at); if (a.inst) Z.tn += 1; const node = { Z, seq: [n.seq, it], lastX: x };
      if (Z.kill) { const v = -Z.kill; if (!done || v > dV) { done = node; dV = v; } continue; }
      node.v = val(Z); const j = Math.max(k + (a.inst ? 0 : 1), Math.floor((Z.tn - 3000) / bucket)); const jj = j === k ? k + 1 : j; (Q.get(jj) || Q.set(jj, []).get(jj)).push(node);
    }
    if (done && k > 40 && !Q.size) break; if (done && k * bucket > -dV + 1500) break;
    if (k % 10 === 0) yield { t: k * bucket / 1000 };
  }
  const out = []; for (let s = done?.seq; s; s = s[0]) out.push(s[1]); return out.reverse();
}
