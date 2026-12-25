// Loads the shipped database, then brings it up to date from the official API when the game build has moved on.
import { makeDb, DATA_FILES } from '../core/db.js';
import { normSkill, normTrait } from '../core/normalize.js';
const API = 'https://api.guildwars2.com/v2';
const idb = (mode, f) => new Promise((ok, no) => { const r = indexedDB.open('gw2rot', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onerror = () => no(r.error); r.onsuccess = () => { const t = r.result.transaction('kv', mode), q = f(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onerror = () => no(t.error); }; });
const cacheGet = k => idb('readonly', s => s.get(k)).catch(() => undefined), cachePut = (k, v) => idb('readwrite', s => s.put(v, k)).catch(() => 0);
export async function loadRaw(progress) {
  let done = 0; const out = {};
  await Promise.all(DATA_FILES.map(async f => { const r = await fetch(`data/${f}.json`); if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`); out[f] = await r.json(); progress?.(++done / DATA_FILES.length); }));
  return out;
}
const getJ = async u => { const r = await fetch(u); if (!r.ok && r.status !== 206) throw new Error(`${r.status} from the API`); return r.json(); };
const factKey = o => JSON.stringify([o.f || 0, o.tf || 0]);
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
export async function refresh(rawDb, status) {
  const now = (await getJ(`${API}/build`)).id, base = rawDb.meta.gw2Build; let pack = await cacheGet('live');
  if (now === base) return { build: now, state: 'current', changes: [] };
  if (pack?.build !== now) {
    status?.('Downloading skills and traits'); const pull = async (e, ids) => { const out = []; let k = 0; const parts = []; for (let i = 0; i < ids.length; i += 200) parts.push(ids.slice(i, i + 200)); await Promise.all(Array.from({ length: 4 }, async () => { while (k < parts.length) { const p = parts[k++]; out.push(...await getJ(`${API}/${e}?v=latest&ids=${p}`)); status?.(`Downloading ${e}: ${out.length} of ${ids.length}`); } })); return out; };
    const all = await getJ(`${API}/skills?v=latest`), have = new Set(rawDb.skills.map(s => s.id)), fresh = all.filter(i => have.has(i) || i > Math.max(...[...have].filter(x => x < 2e6)) - 1);
    pack = { build: now, skills: (await pull('skills', fresh)).filter(s => s.professions?.length || have.has(s.id)).map(normSkill), traits: (await pull('traits', await getJ(`${API}/traits?v=latest`))).map(normTrait) }; await cachePut('live', pack);
  }
  const changes = [], S = new Map(rawDb.skills.map(s => [s.id, s])), T = new Map(rawDb.traits.map(t => [t.id, t]));
  for (const s of pack.skills) { const o = S.get(s.id); if (!o) { S.set(s.id, { ...s, changed: 1 }); changes.push({ kind: 'skill', o: s, isNew: true, was: [], now: [] }); continue; } if (factKey(o) !== factKey(s)) changes.push({ kind: 'skill', o: s, ...diffFacts(o, s) }); S.set(s.id, mergeSkill(o, s)); }
  for (const t of pack.traits) { const o = T.get(t.id); if (!o || factKey(o) !== factKey(t)) changes.push({ kind: 'trait', o: t, isNew: !o, ...(o ? diffFacts(o, t) : { was: [], now: [] }) }); T.set(t.id, t); }
  rawDb.skills = [...S.values()]; rawDb.traits = [...T.values()]; rawDb.meta = { ...rawDb.meta, live: now };
  return { build: now, state: 'updated', changes };
}
const recs = new Map();
export async function bench(slug) { if (!recs.has(slug)) recs.set(slug, fetch(`data/bench/${slug}.json`).then(r => { if (!r.ok) throw new Error('Benchmark file missing'); return r.json(); })); return recs.get(slug); }
export { makeDb };
