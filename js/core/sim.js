// Deterministic expected-value combat simulator.
// Strikes use expected crits; conditions live in per-second buckets, which reproduces
// GW2's "n full ticks + one partial tick" exactly and makes end-of-fight truncation free.
// State is small and flat so the optimizer can clone and branch it cheaply.

export const CONDS = ['Bleeding', 'Burning', 'Poison', 'Torment', 'Confusion', 'Vulnerability', 'Weakness', 'Chilled', 'Crippled', 'Immobile', 'Slow', 'Blind', 'Fear', 'Taunt'];
export const CI = Object.fromEntries(CONDS.map((c, i) => [c, i]));
const DMG_CONDS = 5;
export const BOONS = ['Might', 'Fury', 'Quickness', 'Alacrity', 'Swiftness', 'Vigor', 'Regeneration', 'Protection', 'Resolution', 'Resistance', 'Stability', 'Aegis'];
export const BI = Object.fromEntries(BOONS.map((c, i) => [c, i]));
// [base, per condition damage] at level 80, PvE. Torment/confusion: stationary, idle target.
export const TICK = [[22, 0.06], [131, 0.155], [33.5, 0.06], [31.8, 0.09], [18.25, 0.05]];
const SOFT_CC = [0, 0, 0, 0, 0, 0, 20, 33, 15, 50, 50, 20, 100, 100]; // defiance damage per second
const RING = 128, NC = CONDS.length;
const P = 0, PR = 1, TO = 2, VI = 3, FE = 4, CD = 5, EX = 6, CO = 7, HE = 8;

export function newState(M) {
  const S = {
    t: 0, strike: 0, cond: 0, heal: 0, barrier: 0, cleanse: 0, bb: 0, hpT: M.env.hp,
    ready: new Float64Array(M.nCd), ammo: Float64Array.from(M.ammoMax), ammoT: new Float64Array(M.nCd),
    bE: new Float64Array(M.nBuff), bS: new Float64Array(M.nBuff), icd: new Float64Array(M.nTrig), acc: new Float64Array(M.nTrig),
    ring: new Float64Array(DMG_CONDS * RING), sec: 0, soft: new Float64Array(NC), boon: new Float64Array(BOONS.length),
    res: Float64Array.from(M.resInit), resT: 0, ws: 0, ov: 0, a1: M.startAtt, a2: M.startAtt, leg: 0,
    last: -1, lastT: 0, chain: -1, chainT: 0, fieldT: 0, field: '', swapT: 0, dodgeN: 0,
    pT: [], pA: [], pC: [], pH: [], pK: [], n: 0, by: null, cby: null, ser: null,
  };
  for (const [b, st] of M.initBuffs) { S.bE[b] = 1e12; S.bS[b] = st; }
  return S;
}
export function clone(S) {
  const o = Object.assign({}, S);
  o.ready = S.ready.slice(); o.ammo = S.ammo.slice(); o.ammoT = S.ammoT.slice(); o.bE = S.bE.slice(); o.bS = S.bS.slice();
  o.icd = S.icd.slice(); o.acc = S.acc.slice(); o.ring = S.ring.slice(); o.soft = S.soft.slice(); o.boon = S.boon.slice(); o.res = S.res.slice();
  o.pT = S.pT.slice(); o.pA = S.pA.slice(); o.pC = S.pC.slice(); o.pH = S.pH.slice(); o.pK = S.pK.slice();
  if (S.by) o.by = new Map(S.by); if (S.cby) o.cby = S.cby.slice(); if (S.ser) o.ser = S.ser.slice();
  return o;
}

const stacks = (S, b) => S.bE[b] > S.t ? S.bS[b] : 0;
const per = (M, S, m) => {
  switch (m.pk) {
    case 0: return 1;
    case 1: return Math.min(m.max, M.env.nBoons);
    case 2: return Math.min(m.max, M.env.nConds);
    case 3: return Math.min(m.max, M.env.vuln);
    case 4: return Math.min(m.max, M.env.might);
    default: return Math.min(m.max, stacks(S, m.b));
  }
};
const sum = (M, S, list) => { let x = 0; for (let i = 0; i < list.length; i++) { const m = list[i]; if (!m.w || m.w(S)) x += m.v * per(M, S, m); } return x; };
const prod = (M, S, list) => { let x = 1; for (let i = 0; i < list.length; i++) { const m = list[i]; if (!m.w || m.w(S)) x *= 1 + m.v * per(M, S, m); } return x; };

// Current attributes. Memoised on the timestamp/version pair since many hits share an instant.
function stats(M, S) {
  const st = M.sets[S.ws] || M.sets[0], o = M._o; o.set(st.base);
  for (let i = 0; i < M.dyn.length; i++) { const m = M.dyn[i]; if (!m.w || m.w(S)) o[m.a] += m.v * per(M, S, m); }
  if (M.dynConv.length) for (const c of M.dynConv) if (c.w(S)) o[c.b] += st.base[c.a] * c.v;
  const mg = M.env.might; o[P] += mg * M.mightPow; o[CD] += mg * M.mightCd;
  return o;
}
export function addCond(M, S, c, n, dur, a) {
  const D = Math.min(2, 1 + (M._o[EX] / 1500) + M.condDur + (M.dur[c] || 0) + (a >= 0 && M.act[a].durX || 0) + M.setDur(S, c) + sum(M, S, M.condDurDyn));
  const d = dur * D;
  if (c < DMG_CONDS) {
    const b = c * RING, s0 = Math.floor(S.t / 1000), f = Math.min(Math.floor(d), RING - 2);
    for (let k = 1; k <= f; k++) S.ring[b + ((s0 + k) & (RING - 1))] += n;
    if (d > f) S.ring[b + ((s0 + f + 1) & (RING - 1))] += n * (d - f);
    if (S.css) S.css[c] += n * d;
  } else S.soft[c] += n * d;
  if (SOFT_CC[c]) S.bb += SOFT_CC[c] * d * n;
}
const giveBuff = (S, b, dur, n, max, cap) => {
  const on = S.bE[b] > S.t, e = S.t + dur * 1000;
  S.bS[b] = Math.min(max, (on ? S.bS[b] : 0) + n);
  S.bE[b] = cap && on ? Math.min(S.bE[b] + dur * 1000, S.t + cap * 1000) : Math.max(S.bE[b], e); // cap => duration stacks
};
function hitDamage(M, S, coef, ws, a) {
  const o = stats(M, S), A = a >= 0 ? M.act[a] : null;
  const cr = Math.min(1, Math.max(0, (o[PR] - 895) / 2100 + M.sets[S.ws]?.crit + sum(M, S, M.crit)));
  const cm = (1.5 + o[FE] / 1500) * prod(M, S, M.critDmg);
  M._cr = cr;
  let x = ws * o[P] * coef / M.env.armor * (1 + cr * (cm - 1)) * prod(M, S, M.sMul) * M.setS(S) * M.env.vulnMul;
  if (A && A.sX) for (const m of A.sX) if (!m.w || m.w(S)) x *= 1 + m.v;
  return x;
}
function fire(M, S, ev, a, count = 1) {
  const L = M.trig[ev]; if (!L) return;
  for (let i = 0; i < L.length; i++) {
    const T = L[i]; if (T.set !== undefined && T.set !== S.ws) continue;
    if (T.w && !T.w(S)) continue;
    if (T.icd && S.icd[T.i] > S.t) continue;
    let times = count * T.p;
    if (ev === 'crit') times *= M._cr;
    if (T.icd || T.need) { // discrete with cooldown: fire when the expected count reaches one
      S.acc[T.i] += times; const need = T.need || (times >= 0.5 ? 0 : 1);
      if (S.acc[T.i] < need) continue;
      S.acc[T.i] = 0; times = 1; if (T.icd) S.icd[T.i] = S.t + T.icd * 1000;
    }
    if (times <= 0) continue;
    const n = T.n === 'burst' ? (a >= 0 ? M.act[a].burst || 1 : 1) : T.n;
    if (T.b >= 0) giveBuff(S, T.b, T.dur, n * times, T.max, T.cap);
    if (T.might) S.boon[0] += T.might * times;
    if (T.c >= 0) { stats(M, S); addCond(M, S, T.c, T.cn * times, T.cd, -1); if (S.cby) S.cby.push([T.name, CONDS[T.c], T.cn * times * T.cd]); if (!T.rec) fire(M, S, 'cond:' + CONDS[T.c], -1, times); }
    if (T.hit) { const d = hitDamage(M, S, T.hit * times, T.hws || 690.5, -1); S.strike += d; S.hpT -= d; if (S.by) S.by.set(T.name, (S.by.get(T.name) || 0) + d); }
    if (T.res >= 0) S.res[T.res] = Math.min(M.resMax[T.res], S.res[T.res] + T.resN * times);
    if (T.reset >= 0) S.ready[T.reset] = Math.min(S.ready[T.reset], S.t);
    if (T.cleanse) S.cleanse += T.cleanse * times;
  }
}
function packet(M, S, i) {
  const a = S.pA[i], A = M.act[a], h = S.pH[i], k = S.pK[i];
  if (S.pC[i] > 0) {
    const d = hitDamage(M, S, S.pC[i], A.ws, a); S.strike += d; S.hpT -= d;
    if (S.by) S.by.set(A.id, (S.by.get(A.id) || 0) + d);
    if (A.lifesteal) S.heal += A.lifesteal * h;
    fire(M, S, 'crit', a, h); fire(M, S, 'hit', a, h);
    if (M.resHit) M.resHit(S, A, h);
    if (A.evHit) for (const e of A.evHit) fire(M, S, e, a, h);
  } else stats(M, S);
  if (A.conds) for (const c of A.conds) {
    if (c.k !== undefined && c.k !== k) continue;
    addCond(M, S, c.c, c.n / A.np, c.d, a); if (S.cby) S.cby.push([A.id, CONDS[c.c], c.n / A.np * c.d]);
    if (k === 0) fire(M, S, 'cond:' + CONDS[c.c], a, Math.max(1, Math.min(4, c.n)));
  }
}
function tick(M, S) { // one-second condition tick
  const i = S.sec & (RING - 1); let any = false;
  for (let c = 0; c < DMG_CONDS; c++) if (S.ring[c * RING + i] > 0) { any = true; break; }
  if (any) {
    const o = stats(M, S), m = prod(M, S, M.cMul) * M.setC(S) * M.env.vulnMul;
    for (let c = 0; c < DMG_CONDS; c++) {
      const j = c * RING + i, n = S.ring[j]; if (n <= 0) continue; S.ring[j] = 0;
      let t = TICK[c][0] + TICK[c][1] * o[CD];
      if (c === 1 && M.inferno) t = TICK[1][0] + M.inferno * o[P]; else if (c === 0 && M.bleedPow) t = TICK[0][0] + M.bleedPow * o[P];
      const d = n * t * m * (1 + (M.cm[c] || 0)) * (M.calC ? M.calC[c] : 1);
      S.cond += d; S.hpT -= d; if (S.by) S.by.set(CONDS[c], (S.by.get(CONDS[c]) || 0) + d);
    }
  }
  if (M.bg) { S.strike += M.bg; S.hpT -= M.bg; if (S.by) S.by.set('bg', (S.by.get('bg') || 0) + M.bg); }
  if (S.ser) S.ser.push(S.strike + S.cond);
}
/** Advance the clock, resolving everything due on the way. */
export function advance(M, S, t) {
  for (;;) {
    const nt = (S.sec + 1) * 1000, np = S.pT.length ? S.pT[0] : Infinity;
    if (np <= nt && np <= t) { S.t = Math.max(S.t, np); packet(M, S, 0); S.pT.shift(); S.pA.shift(); S.pC.shift(); S.pH.shift(); S.pK.shift(); }
    else if (nt <= t) { S.t = Math.max(S.t, nt); S.sec++; tick(M, S); }
    else break;
  }
  if (t > S.t) S.t = t;
  const dt = (S.t - S.resT) / 1000; if (dt > 0) { for (let r = 0; r < M.nRes; r++) if (M.regen[r]) S.res[r] = Math.max(0, Math.min(M.resMax[r], S.res[r] + dt * M.regen[r])); S.resT = S.t; }
}
function push(S, t, a, c, h, k) {
  let i = S.pT.length; while (i > 0 && S.pT[i - 1] > t) i--;
  if (i === S.pT.length) { S.pT.push(t); S.pA.push(a); S.pC.push(c); S.pH.push(h); S.pK.push(k); }
  else { S.pT.splice(i, 0, t); S.pA.splice(i, 0, a); S.pC.splice(i, 0, c); S.pH.splice(i, 0, h); S.pK.splice(i, 0, k); }
}
/** Start action `a` now; `dur` = animation length actually used, `frac` < 1 when interrupted. */
export function begin(M, S, a, dur, frac = 1) {
  const A = M.act[a]; S.n++;
  if (A.enter) A.enter(S);
  if (frac >= 1 || A.multi) {
    const np = A.np, k = A.K * Math.min(1, frac) / np, h = A.h / np, t0 = S.t + Math.max(0, Math.min(A.first, dur || A.first)), span = A.field ? A.span : Math.max(0, (dur || 0) - A.first) + A.span;
    if (A.K > 0 || A.conds) for (let i = 0; i < np; i++) push(S, t0 + (np > 1 ? span * i / (np - 1) : 0) + A.delay, a, k, h, i);
  }
  if (frac >= 1) {
    if (A.heal) S.heal += A.heal + A.healC * stats(M, S)[HE]; if (A.barrier) S.barrier += A.barrier + A.barrierC * stats(M, S)[HE];
    if (A.cleanse) S.cleanse += A.cleanse; if (A.bb) S.bb += A.bb;
    if (A.boons) { const bd = Math.min(2, 1 + stats(M, S)[CO] / 1500 + M.boonDur); for (const b of A.boons) S.boon[b.b] += b.n * b.d * bd; }
    if (A.self) for (const b of A.self) giveBuff(S, b.b, b.d, b.n, b.max, 0);
    if (A.ev) for (const e of A.ev) fire(M, S, e, a, 1);
    if (A.cf && S.fieldT > S.t) fire(M, S, 'combo:' + A.cf, a, 1);
    if (A.fieldType) { S.field = A.fieldType; S.fieldT = S.t + A.fieldD; }
    if (A.cf === 'Blast') fire(M, S, 'blast', a, 1);
  }
  S.last = a; S.lastT = S.t;
}
export const endFlush = (M, S, t) => advance(M, S, t);
export const total = S => S.strike + S.cond;
export function fireEvent(M, S, ev, a = -1, n = 1) { stats(M, S); fire(M, S, ev, a, n); }
