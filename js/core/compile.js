// Build + database -> flat numeric model for sim.js
import { gearStats, API_ATTR, WEAPON_STR, UTIL_STR, KIT_STR, TWO_HANDED } from './stats.js';
import { TRAITS, RELICS, SIGILS, PASSIVES } from './mods.js';
import { CONDS, CI, BOONS, BI, addCond } from './sim.js';

const AT = ['pow', 'pre', 'tou', 'vit', 'fer', 'cd', 'exp', 'con', 'heal'], AX = Object.fromEntries(AT.map((a, i) => [a, i]));
export const RES = ['adr', 'init', 'energy', 'lf', 'clones', 'end', 'heat', 'flow'], RX = Object.fromEntries(RES.map((a, i) => [a, i]));
const HARD_CC = /^(Daze|Stun|Knockdown|Knockback|Pull|Launch|Float|Sink|Knocks? ?Back|Level 3 stun)$/i;
const AURA = /Aura$/;
export const DEFAULT_ENV = {
  armor: 2597, hp: 4e6, vuln: 25, might: 25,
  boons: { Fury: 1, Quickness: 1, Alacrity: 1, Swiftness: 1, Vigor: 1, Regeneration: 1, Protection: 1, Resolution: 1, Resistance: 1, Aegis: 1, Stability: 0.1 },
  conds: 12, defiant: 1, assume: {},
};

/** Applies trait-dependent fact overrides and returns the effective fact list. */
export function effFacts(o, traits) {
  const f = (o.f || []).slice(), extra = [], w = o.w ? o.w.slice() : null, same = (x, y) => x && y && x[0] === y[0] && x[1] === y[1] && x[2] === y[2] && x[3] === y[3];
  for (const [t, i, x] of o.tf || []) if (traits.has(t)) {
    if (w && x && (x[0] === 'D' || x[0] === 'B')) { const j = i >= 0 ? w.findIndex(y => same(y, o.f?.[i])) : -1; if (j >= 0) w[j] = x; else if (i < 0 && !w.some(y => same(y, x))) w.push(x); continue; }
    if (i >= 0 && i < f.length) f[i] = x; else extra.push(x);
  }
  const r = f.concat(extra).filter(Boolean); if (!w) return r;
  const out = r.filter(x => x[0] !== 'D' && x[0] !== 'B').concat(w); out.wiki = true; return out;
}
const pickPct = (facts, spec) => { const [label, n] = spec.slice(1).split('#'), m = facts.filter(f => f && f[0] === 'P' && f[1].startsWith(label)); return m[+(n || 0)]?.[2] ?? m[0]?.[2] ?? 0; };
const pickAttr = (facts, spec) => { const m = facts.filter(f => f && f[0] === (spec[0] === 'C' ? 'C' : 'A')); const x = m[+spec.split('#')[1]]; return x ? (spec[0] === 'C' ? x[3] / 100 : x[2]) : 0; };

export function compile(b, db, opt = {}) {
  const env = { ...DEFAULT_ENV, ...(opt.env || {}) }; env.boons = { ...DEFAULT_ENV.boons, ...(opt.env?.boons || {}) }; env.assume = env.assume || {};
  env.nBoons = Object.values(env.boons).filter(x => x >= 0.9).length + (env.might > 0 ? 1 : 0); env.nConds = env.conds; env.vulnMul = 1 + env.vuln / 100;
  const M = { env, build: b, act: [], sMul: [], cMul: [], crit: [], critDmg: [], dyn: [], dynConv: [], condDurDyn: [], dur: {}, cm: {}, trig: {}, initBuffs: [], mightPow: 30, mightCd: 30, _o: new Float64Array(9), _cr: 0, notes: [], bg: opt.bg || 0, calC: opt.calC || null };
  const buffs = new Map(); const B = n => { if (!buffs.has(n)) buffs.set(n, buffs.size); return buffs.get(n); };
  const traitIds = new Set(), traitObjs = [];
  for (const s of b.specs) { const sp = db.specs.get(s.id); if (!sp) continue; for (const t of [...sp.min, ...s.traits]) if (db.traits.has(t)) { traitIds.add(t); traitObjs.push(db.traits.get(t)); } }
  const traitNames = new Set(traitObjs.map(t => t.n)), W = b.weapons;
  M.traitIds = traitIds;
  const elite = b.specs.map(s => db.specs.get(s.id)).find(s => s?.el); M.elite = elite?.n || ''; M.prof = b.prof;
  if (!M.calC) M.calC = db.learned?.res?.[M.elite || M.prof] || null;
  const hasBoon = n => n === 'Might' ? env.might > 0 : (env.boons[n] || 0) >= 0.5;
  // ---- conditions ("when" strings) -> predicates, or booleans when static
  const when = (str, set) => {
    if (!str) return true;
    const parts = str.split('&').map(p => {
      if (p.includes('|')) { const r = p.split('|').map(q => when(q, set)); if (r.some(x => x === true)) return true; const f = r.filter(x => typeof x === 'function'); return f.length ? S => f.some(g => g(S)) : false; }
      if (p[0] === '!') { const r = when(p.slice(1), set); return typeof r === 'function' ? S => !r(S) : !r; }
      const [k, v] = p.split(':');
      if (BOONS.some(x => x.toLowerCase() === p)) return hasBoon(p[0].toUpperCase() + p.slice(1));
      switch (k) {
        case 'might10': return env.might >= 10;
        case 't': return v === 'Vulnerability' ? env.vuln > 0 : env.conds > 0;
        case 'trait': return traitNames.has(v);
        case 'below50': return S => S.hpT < env.hp * 0.5; case 'below75': return S => S.hpT < env.hp * 0.75; case 'below25': return S => S.hpT < env.hp * 0.25;
        case 'above50': return S => S.hpT > env.hp * 0.5; case 'above80': return S => S.hpT > env.hp * 0.8; case 'hpAdv': return S => S.hpT < env.hp * 0.999;
        case 'defiant': return env.defiant > 0;
        case 'endNotFull': return true; case 'endFull': return false;
        case 'wep': return S => (W[S.ws] || W[0]).includes(v);
        case 'main': return S => (W[S.ws] || W[0])[0] === v;
        case 'onehand': return S => !TWO_HANDED.has((W[S.ws] || W[0])[0]);
        case 'dualwield': return S => (W[S.ws] || W[0]).length > 1;
        case 'att': return S => S.a1 === v || S.a2 === v;
        case 'ctx': return S => S.ov !== 0 && M.ovName[S.ov] === v;
        case 'shroud': return S => S.ov !== 0 && /Shroud/.test(M.ovName[S.ov]);
        case 'berserk': return S => S.bE[bz] > S.t;
        case 'superspeed': p = 'buff:Superspeed'; // falls through
        case 'buff': { const i = B(v || 'Superspeed'); return S => S.bE[i] > S.t && S.bS[i] > 0; }
        default: return true;
      }
    });
    if (parts.some(x => x === false)) return false; const f = parts.filter(x => typeof x === 'function');
    return f.length === 0 ? true : f.length === 1 ? f[0] : S => f.every(g => g(S));
  };
  const bz = B('Berserk'); B('Superspeed');
  const PK = { boons: 1, conds: 2, vuln: 3, might: 4 };
  let nT = 0; const sets = [];
  for (let i = 0; i < Math.max(1, W.length); i++) sets.push(gearStats(b, db.gear, i));
  const flat = new Float64Array(9), conv = [];
  const val = (v, facts) => typeof v === 'number' ? v : typeof v !== 'string' ? 0 : v[0] === '%' ? pickPct(facts, v) : pickAttr(facts, v);
  const setMods = sets.map(() => ({ s: 1, c: 1 }));
  const addDef = (name, d, facts, set) => {
    const mk = (e, scale) => { const w = when(e[1], set); if (w === false) return null; const o = { v: val(e[0], facts) * scale, w: w === true ? null : w, pk: 0, max: 1, n: name }; if (e[2]) { o.pk = PK[e[2]] || 5; o.max = e[3] || 25; if (o.pk === 5) o.b = B(e[2]); } return o.v ? o : null; };
    const put = (L, a) => { const x = mk(a, 0.01); if (x) L.push(x); };
    for (const e of d.stat || []) { const [a, amt, w0, pr, mx] = e, w = when(w0, set); if (w === false) continue; const v = val(amt, facts); if (w === true && !pr) flat[AX[a]] += v; else M.dyn.push({ a: AX[a], v, w: w === true ? null : w, pk: pr ? 5 : 0, max: mx || 1, b: pr ? B(pr) : -1, n: name }); }
    for (const [f, t, v, w0] of d.conv || []) { const w = when(w0, set); if (w === false) continue; const x = val(v, facts); if (w === true) conv.push([AX[f], AX[t], x]); else M.dynConv.push({ a: AX[f], b: AX[t], v: x, w }); }
    const isSet = set !== undefined;
    for (const e of d.s || []) if (isSet) setMods[set].s += e[0] / 100; else put(M.sMul, e);
    for (const e of d.c || []) if (isSet) setMods[set].c += e[0] / 100; else put(M.cMul, e);
    for (const e of d.all || []) { put(M.sMul, e); put(M.cMul, e); }
    for (const e of d.crit || []) put(M.crit, e); for (const e of d.critDmg || []) put(M.critDmg, e); for (const e of d.condDur || []) put(M.condDurDyn, e);
    for (const [c, v] of Object.entries(d.dur || {})) M.dur[CI[c]] = (M.dur[CI[c]] || 0) + val(v, facts) / 100;
    for (const [c, v] of Object.entries(d.cm || {})) M.cm[CI[c]] = (1 + (M.cm[CI[c]] || 0)) * (1 + val(v, facts) / 100) - 1;
    if (d.durWep) (M.durWep ||= []).push([d.durWep[0], val(d.durWep[1], facts) / 100]);
    if (d.sWep) (M.sWep ||= []).push([d.sWep[0].split('|'), val(d.sWep[1], facts) / 100]);
    if (d.sTag) (M.sTag ||= []).push([d.sTag[0], val(d.sTag[1], facts) / 100]);
    if (d.inferno) M.inferno = val(d.inferno, facts) / 100; if (d.bleedPow) M.bleedPow = val(d.bleedPow, facts) / 100;
    if (d.mightPow) M.mightPow += val(d.mightPow, facts); if (d.mightCd) M.mightCd += d.mightCd;
    if (d.swapCd) M.swapMul = d.swapCd; if (d.maxInit) M.maxInit = d.maxInit;
    if (d.critAdr) M.critAdr = (M.critAdr || 0) + d.critAdr; if (d.critAdrWep) M.critAdrWep = d.critAdrWep;
    for (const t of d.trig || []) {
      const T = { i: nT++, name: t.name || name, on: t.on, p: t.p ?? 1, icd: t.icd || 0, need: t.count || 0, b: -1, c: -1, res: -1, reset: -1, resetName: t.reset, hit: t.hit || 0, cleanse: t.cleanse || 0, set, w: null };
      const lr = db.learned?.procs?.[T.name]; if (lr && T.hit) T.hit = lr.k; T.cm = db.learned?.condProcs?.[T.name];
      if (t.buff) { if (t.buff[0] === 'Might') T.might = t.buff[1] * t.buff[2]; else { T.b = B(t.buff[0]); T.dur = t.buff[1]; T.n = t.buff[2]; T.max = t.buff[3]; T.cap = t.buff[4] || 0; } }
      if (t.cond) { T.c = CI[t.cond[0]]; T.cn = t.cond[1] * (T.cm?.[t.cond[0]] ?? 1); T.cd = t.cond[2]; T.rec = t.on.startsWith('cond:'); }
      if (t.res) { T.res = RX[t.res[0]]; T.resN = t.res[1]; }
      (M.trig[t.on] ||= []).push(T);
    }
  };
  for (const t of traitObjs) { const d = TRAITS[t.n]; if (d) addDef(t.n, d, effFacts(t, traitIds)); }
  const relic = db.gear.relics.find(r => r.id === b.relic); M.relic = relic?.n; if (relic && RELICS[relic.n]) addDef('Relic of the ' + relic.n, RELICS[relic.n], []);
  W.forEach((_, i) => (b.sigils[i] || b.sigils[0] || []).forEach(id => { const s = db.gear.sigils.find(x => x.id === id); if (s && SIGILS[s.n]) addDef('Sigil of ' + s.n, SIGILS[s.n], [], i); }));
  for (const id of b.skills) { const s = db.skills.get(id); if (s && PASSIVES[s.n]) addDef(s.n, PASSIVES[s.n], []); }
  // Buffs with no modelled trigger: hold them at an assumed average (measured in the benchmark log, or user-set).
  const triggered = new Set(Object.values(M.trig).flat().map(t => t.b));
  for (const [n, u] of Object.entries(env.assume)) if (buffs.has(n) && (opt.assumeAll || !triggered.has(buffs.get(n)))) M.initBuffs.push([buffs.get(n), u]);
  for (const [n, i] of buffs) if (!triggered.has(i) && !(n in env.assume) && !['Superspeed', 'Berserk'].includes(n)) M.notes.push(n);

  M.condDur = 0; M.boonDur = sets[0].boonDur;
  M.sets = sets.map(s => {
    const base = Float64Array.from(AT.map(a => s[a])); const pre = base.slice();
    for (const [f, t, p] of s.conv) base[AX[t]] += pre[AX[f]] * p; // consumables convert gear stats
    for (let i = 0; i < 9; i++) base[i] += flat[i];
    const bc = base.slice(); for (const [f, t, p] of conv) base[t] += bc[f] * p;
    return { base, crit: s.crit, condDur: s.condDur, dur: s.dur };
  });
  const setDurT = M.sets.map(s => CONDS.map(c => (s.dur[c] || 0) + s.condDur));
  M.setDur = (S, c) => (setDurT[S.ws] || setDurT[0])[c]; M.setS = S => (setMods[S.ws] || setMods[0]).s; M.setC = S => (setMods[S.ws] || setMods[0]).c;
  // fury is +25% crit in PvE and applied here so its uptime can be fractional
  if (env.boons.Fury > 0) M.crit.push({ v: 0.25 * Math.min(1, env.boons.Fury), w: null, pk: 0, max: 1, n: 'Fury' });
  M.nTrig = nT; M.buffIx = buffs; M.B = B; M.effFacts = o => effFacts(o, traitIds);
  M.ovName = ['']; M.startAtt = b.prof === 'Elementalist' ? 'Fire' : '';
  M.nRes = RES.length; M.regen = new Float64Array(M.nRes); M.resMax = new Float64Array(M.nRes).fill(1e9); M.resInit = new Float64Array(M.nRes);
  M.cdNames = []; M.ammoMax = []; M.nCd = 0; M.byId = new Map();
  M.nBuff = 0; M.finish = () => { M.nBuff = buffs.size; M.nCd = M.cdNames.length; for (const L of Object.values(M.trig)) for (const T of L) if (T.resetName) { const i = M.cdNames.indexOf(T.resetName); T.reset = i; } return M; };
  return M;
}

/** Translate one skill record into a simulator action (damage side only; legality lives in palette.js). */
export function makeAction(M, db, sk, cal) {
  const f = M.effFacts(sk), L = db.learned?.skills?.[sk.id], cats = sk.cat || [], q = M.env.boons.Quickness >= 0.5 ? 1 : 1.5;
  const A = { id: sk.id, n: sk.n, ic: sk.ic, K: 0, h: 0, np: 1, first: 0, span: 0, delay: 40, conds: null, boons: null, self: null, ev: [], evHit: [], sX: null, ws: UTIL_STR, cat: cats };
  const main = (M.build.weapons[0] || [])[0], wt = sk.wt;
  A.ws = wt && WEAPON_STR[wt] ? WEAPON_STR[wt] : sk.ty === 'Bundle' ? KIT_STR : sk.ty === 'Weapon' || sk.ty === 'Transform' || /^Weapon/.test(sk.sl || '') ? 1000 : /^Profession|Toolbelt/.test(sk.sl || '') ? WEAPON_STR[main] || 1000 : UTIL_STR;
  A.isWeapon = !!(wt && WEAPON_STR[wt]) || sk.ty === 'Weapon';
  // -- timing
  const tm = sk.tm; let full = 0, min = 0;
  if (tm) { full = tm.q; min = tm.m; } else if (sk.ct > 0) { full = Math.round((sk.ct * 1000 / 1.5 + 80) / 40) * 40; min = Math.round(sk.ct * 1000 / 1.5 / 40) * 40; }
  A.full = Math.round(full * q); A.min = Math.round(min * q); A.first = A.min; A.timing = tm ? 'log' : sk.ct !== undefined ? 'wiki' : 'none';
  // -- strikes: learned coefficient if we have one, else a reading of the tooltip facts
  const D = f.filter(x => x[0] === 'D'), seen = new Set(); let K = 0, h = 0;
  const W = f.wiki;
  for (const [, n, c, label] of D) { if (W) { if (/Minimum|Level [12]|Untargeted/i.test(label) && D.length > 1) continue; K += n * c; h += n; continue; } const l = label.replace(/\d.*/, ''); if (seen.has(l) || /Minimum|Maximum|Level [12]|under 50|Untargeted|Disable/i.test(label)) continue; seen.add(l); K += n * c; h += n; }
  A.K0 = K; A.h0 = h;
  if (L && L.k !== undefined) { K = (L.e?.[M.elite] ?? L.k) * (sk.kx || 1); h = L.h || h || 1; A.src = 'learned'; } else A.src = K ? 'tooltip' : 'none';
  if (cal?.k?.[sk.id] !== undefined) { K = cal.k[sk.id] * (sk.kx || 1); h = cal.h[sk.id] || h; A.src = 'calibrated'; }
  A.K = K; A.h = K > 0 ? Math.max(1, h) : 0;
  const durF = Math.max(0, ...f.filter(x => x[0] === 'T' && /^(Duration|Field Duration|Symbol Duration|Combo Field Duration)$/.test(x[1])).map(x => x[2])), field = f.find(x => x[0] === 'F');
  if (field) { A.fieldType = field[1]; A.fieldD = Math.max(1, durF || 3) * 1000; }
  if ((field || cats.includes('Well') || cats.includes('Symbol') || cats.includes('Trap')) && durF && h > 1) { A.field = 1; A.span = durF * 1000 * (h - 1) / h; }
  A.np = Math.max(1, Math.min(8, Math.round(A.h) || 1));
  if (!A.field && A.h > 2 && A.full) A.first = Math.min(A.min, A.full * 0.25); A.multi = A.h > 2;
  const cf = f.find(x => x[0] === 'CF'); if (cf) A.cf = cf[1];
  // -- conditions
  const cm = new Map(), mult = f.find(x => x[0] === 'N' && /Number of (Grenades|Impacts|Attacks)/.test(x[1]))?.[2] || 1;
  for (const x of f) if (x[0] === 'B' && x[1] in CI && x[2] > 0) { const c = CI[x[1]], y = cm.get(c); if (y && W && c < 5) { y.d = (y.n * y.d + x[3] * x[2]) / (y.n + x[3]); y.n += x[3]; } if (!y) cm.set(c, { c, n: x[3] * (c < 5 && !W ? Math.min(mult, 12) : 1), d: x[2] }); }
  A.cond0 = [...cm.values()].map(x => ({ ...x }));
  const lc = sk.cx ? null : cal?.c?.[sk.id] || L?.c;
  if (lc) for (const [cn, ss] of Object.entries(lc)) { const c = CI[cn], x = cm.get(c); if (x) x.n = ss / x.d; else if (ss > 0.05) cm.set(c, { c, n: ss / 5, d: 5 }); }
  if (cm.size) A.conds = [...cm.values()].filter(x => x.n > 0);
  // -- everything else
  const bo = [], self = []; let cc = 0;
  for (const x of f) {
    if (x[0] === 'B') { if (x[1] in BI) bo.push({ b: BI[x[1]], n: x[3], d: x[2] }); else if (AURA.test(x[1])) A.ev.push('aura'); else if (M.buffIx.has(x[1]) && x[2] > 0) self.push({ b: M.buffIx.get(x[1]), d: x[2], n: x[3], max: 25 }); }
    else if (x[0] === 'T' && HARD_CC.test(x[1])) cc += Math.max(25, x[2] * 100);
    else if (x[0] === 'N' && /^(Knockback|Pull|Launch)$/.test(x[1])) cc += 150;
    else if (x[0] === 'N' && /Defiance/.test(x[1])) cc = x[2];
    else if (x[0] === 'N' && /Conditions (Removed|Converted|Transferred)|Self Condition Removal/.test(x[1])) A.cleanse = Math.max(A.cleanse || 0, x[2]);
    else if (x[0] === 'A' && x[1] === 'Healing' && x[2] > 0 && !/Barrier|per |Passive|Damage/i.test(x[4]) && !A.heal) { A.heal = x[2] * x[3]; A.healC = x[3] * 1.0; }
    else if (x[0] === 'A' && /Barrier/i.test(x[4]) && !A.barrier) { A.barrier = x[2] * x[3]; A.barrierC = x[3] * 0.8; }
    else if (x[0] === 'X' && x[1] === 'Explosion') A.evHit.push('explosion');
  }
  if (bo.length) A.boons = bo; if (self.length) A.self = self; if (cc) { A.bb = cc; A.ev.push('disable'); }
  for (const c of cats) A.ev.push('cat:' + c, ...(c === 'Virtue' ? ['virtue'] : [])); if (cats.includes('Symbol')) A.evHit.push('hitcat:Symbol');
  if (cats.includes('Burst') || cats.includes('PrimalBurst')) { A.ev.push('burst'); A.burst = Math.max(1, Math.round((sk.cost || 10) / 10)); if (cats.includes('PrimalBurst')) A.burst = 3; }
  if (wt) A.evHit.push('hitwep:' + wt);
  if (M.prof === 'Thief' && sk.sl === 'Profession_1') A.ev.push('steal');
  if (M.elite === 'Antiquary' && /artifact/i.test(sk.d || '')) A.ev.push('artifact');
  if (M.prof === 'Mesmer' && /^Profession_[1-5]$/.test(sk.sl || '')) A.ev.push('shatter');
  if (/clone|illusion/i.test(sk.d || '') && /summon|create|clone/i.test(sk.d || '') && sk.sl !== 'Profession_1') A.ev.push('clone');
  if (M.elite === 'Amalgam' && /^Profession_[2-4]$/.test(sk.sl || '')) { A.ev.push('morph'); A.morph = 1; }
  const rd = sk.rd ?? f.find(x => x[0] === 'R')?.[1] ?? 0, am = f.find(x => x[0] === 'N' && /^(Maximum Count|Casts|Ammunition)$/.test(x[1]))?.[2], ar = f.find(x => x[0] === 'T' && x[1] === 'Count Recharge')?.[2];
  A.cd = rd * 1000; if (am > 1 && ar) { A.ammo = am; A.ammoCd = ar * 1000; }
  if (A.isWeapon && (rd > 0 || sk.ini || sk.cost)) A.evHit1 = 'wskillcd'; if (A.isWeapon && Math.max(rd, ar || 0) >= 20) A.ev.push('wskill20'); if (A.evHit1) A.ev.push(A.evHit1);
  for (const [w, v] of M.durWep || []) if (wt === w) A.durX = (A.durX || 0) + v;
  for (const [w, v] of M.sWep || []) if (w.includes(wt)) (A.sX ||= []).push({ v, w: null });
  for (const [t, v] of M.sTag || []) if (A[t]) (A.sX ||= []).push({ v, w: null });
  A.ini = sk.ini || 0; A.cost = sk.cost || 0; A.sl = sk.sl; A.sk = sk;
  if (!A.ev.length) A.ev = null; if (!A.evHit.length) A.evHit = null;
  return A;
}
