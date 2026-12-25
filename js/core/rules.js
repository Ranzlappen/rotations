// What may be cast when. Combines the database (weapon, attunement, kit, chain, recharge, cost)
// with evidence from benchmark logs for everything the database is silent about.
import { envFrom } from './replay.js';
import { TWO_HANDED } from './stats.js';
const ATT1 = /^(Fire|Water|Air|Earth) Attunement$/, DUAL = /^(?:Dual )?(Fire|Water|Air|Earth)(?: (Fire|Water|Air|Earth))? Attunement$/;
export const SWAP = -2;
const SHROUD = { has: n => !!n && /Shroud/.test(n), [Symbol.iterator]: function* () { yield 'Death Shroud'; } };

/** Static context requirement of a skill in this build, and what casting it changes. */
export function contexts(b, db) {
  const parentOf = new Map(), byName = new Map(), W = b.weapons.map(w => w.filter(Boolean));
  for (const s of db.skills.values()) {
    for (const k of [...(s.bun || []), ...(s.tra || [])]) if (k && k !== s.id) (parentOf.get(k) || parentOf.set(k, new Set()).get(k)).add(s.n);
    if (s.pr === b.prof || !s.pr) (byName.get(s.n) || byName.set(s.n, []).get(s.n)).push(s);
  }
  const openers = new Set([...parentOf.values()].flatMap(x => [...x]));
  return {
    W, parentOf, openers, byName,
    of(sk) {
      const r = { ws: null, ov: null, att: null, dual: null, prev: null, sets: null }, m = sk.n?.match(DUAL);
      if (m && b.prof === 'Elementalist') { r.toAtt = [m[1], m[2] || (sk.n.startsWith('Dual') ? m[1] : null)]; return r; }
      if (sk.id === SWAP) { r.swap = 1; return r; }
      const par = parentOf.get(sk.id), sh = par?.has('Death Shroud'); const ex = sk.n?.match(/^(?:Exit|Deactivate|Dismiss) (.*)/);
      if (ex) { r.exit = 1; r.ov = new Set([ex[1], 'Enter ' + ex[1], 'Engage ' + ex[1], 'Summon ' + ex[1]]); return r; }
      if (/(?:^| )(Shroud|Shadow Shroud)$|^(Enter|Engage) /.test(sk.n) && /^Profession/.test(sk.sl || 'Profession')) { r.open = sk.n; return r; }
      if (par) r.ov = sh ? SHROUD : par;
      if (sk.wt && sk.wt !== 'None' && !par) {
        const sl = +(sk.sl || '').replace('Weapon_', ''), off = sl > 3, two = W.map(w => TWO_HANDED.has(w[0]));
        const ok = W.map((w, i) => (off ? (two[i] ? w[0] === sk.wt : w[1] === sk.wt) : w[0] === sk.wt) && (!sk.dw || sk.dw === 'Nothing' || w[1] === sk.dw));
        r.sets = ok; r.ws = ok.some(Boolean) ? ok : null; r.equipped = ok.some(Boolean);
        if (sk.at) { r.att = sk.at; if (sk.a2) r.dual = sk.a2; r.off = off; }
      }
      if (sk.prev && db.skills.get(sk.prev)?.next === sk.id) r.prev = sk.prev;
      if (openers.has(sk.n)) r.open = sk.n;
      return r;
    },
  };
}
/** Smallest observed time between a cast and the k-th cast after it. */
export function gaps(times, K = 6) { const g = []; for (let k = 1; k <= K; k++) { let m = Infinity; for (let i = k; i < times.length; i++) m = Math.min(m, times[i] - times[i - k]); g.push(m); } return g; }

/** Drops the extra "Weapon Swap" arcdps writes when a kit, shroud or conjure is equipped. */
export const opens = sk => !!sk && sk.pr !== 'Revenant' && (!!(sk.bun || sk.tra) || /^(Exit|Enter|Engage|Deactivate|Summon Cyclone|Dismiss|Unsheathe|Sheathe) |Shroud$/.test(sk.n));
export const clean = (casts, db) => casts.filter((c, i) => !(c[1] === SWAP && i > 0 && casts[i - 1][2] <= 50 && c[0] - casts[i - 1][0] <= 5 && opens(db.skills.get(casts[i - 1][1]))));
export function logEvidence(L, isInstant, db) {
  const T = new Map(), step = new Map(), pred = new Map(); let last = null, lastT = 0;
  const C = clean(L.casts, db);
  C.forEach(([t, id, dur, cut], i) => {
    (T.get(id) || T.set(id, []).get(id)).push(t);
    (pred.get(id) || pred.set(id, new Set()).get(id)).add(last);
    if (!isInstant(id, dur)) {
      let n = i + 1; while (n < C.length && isInstant(C[n][1], C[n][2])) n++;
      const s = n < C.length ? C[n][0] - t : dur; if (!cut || dur > 300) (step.get(id) || step.set(id, []).get(id)).push([s, dur]);
      last = id; lastT = t;
    }
  });
  return { T, step, pred, n: C.length };
}
export { envFrom, ATT1 };
