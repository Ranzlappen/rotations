import { html, raw, $, $$, fmt, k, icon, opts, toast, store } from './dom.js';
import { loadRaw, refresh, bench, makeDb } from './data.js';
import { fromBench, PROFS } from '../core/build.js';
import { makePlan, play, metrics, pack, unpack, valueActs, METRICS } from '../core/optimize.js';
import * as rotation from './rotation.js';
import * as build from './build.js';
import * as skills from './skills.js';
import * as logs from './logs.js';
import * as practice from './practice.js';
import * as about from './about.js';

const VIEWS = { rotation: ['Rotation', rotation], build: ['Build', build], practice: ['Practice', practice], logs: ['Logs', logs], skills: ['Skills', skills], about: ['Accuracy', about] };
/** The one shared state object. Views read it and call app.update() after changing it. */
export const app = {
  raw: null, db: null, build: null, rec: null, env: null, horizon: 0, seq: null, undo: [], weights: store.get('weights', { dps: 100 }), win: store.get('win', 10), time: store.get('time', 30),
  P: null, Z: null, m: null, ref: null, tab: 'rotation', changes: [], live: null, workers: [],
  get skill() { return id => this.db.skills.get(id) || (id === -2 ? { id: -2, n: 'Weapon swap' } : { id, n: 'Skill ' + id }); },
};
const elite = b => b.specs.map(s => app.db.specs.get(s.id)).find(s => s?.el)?.n;

/** Nearest logged benchmark of the same elite spec: supplies measured timings and a starting rotation. */
export async function nearest(b) {
  const e = elite(b), c = app.raw.bench.filter(x => x.log && x.prof === b.prof.toLowerCase() && x.spec === e); let best = null, bs = -1;
  for (const x of c) { const r = await bench(x.slug), q = r.build, flat = b.weapons.flat(), s = r.build.weapons.flat().filter(w => flat.includes(w)).length * 3 + q.skills.filter(i => b.skills.includes(i)).length + q.specs.flatMap(z => z[1]).filter(t => b.specs.some(z => z.traits.includes(t))).length + (x.slug === b.bench ? 5 : 0); if (s > bs) { bs = s; best = r; } }
  return best;
}
export function compute() {
  const P = makePlan(app.build, app.db, { rec: app.rec, env: app.env || {}, horizon: app.horizon }); valueActs(P); app.P = P;
  const seq = app.seq ? unpack(P, app.seq) : P.seq0, kept = [];
  if (P.seq0) { const Z = play(P, P.seq0, { detail: true }); app.ref = { Z, m: metrics(P, Z, app.win) }; } else app.ref = null;
  app.Z = play(P, seq || [], { detail: true, kept }); app.lost = (seq || []).length - app.Z.dropped; app.seq = pack(P, kept); app.edited = !!app.dirty; app.m = metrics(P, app.Z, app.win);
  store.set('session', { build: app.build, rec: app.rec?.own ? null : app.rec?.slug, env: app.env, horizon: app.horizon, seq: app.dirty ? app.seq : null, dirty: app.dirty });
}
export function update({ keepTab = false } = {}) { try { compute(); } catch (e) { console.error(e); toast('This build could not be simulated: ' + e.message); return; } head(); if (!keepTab) show(app.tab); }
export function setSeq(seq, note) { app.undo.push(app.seq); if (app.undo.length > 60) app.undo.shift(); app.seq = seq; app.dirty = true; update(); if (note) toast(note); }
export async function loadBench(slug) { app.rec = null; const r = await bench(slug); app.build = fromBench(r, app.db.gear); app.rec = r.log_ ? r : await nearest(app.build); app.seq = null; app.dirty = false; app.undo = []; app.env = null; update(); }
/** After a build edit the closest benchmark may differ. */
export async function rebuilt() { if (!app.rec?.own) app.rec = await nearest(app.build); update(); }

function head() {
  const b = app.build, list = app.raw.bench.filter(x => x.prof === b.prof.toLowerCase()), real = app.rec?.slug === b.bench ? app.rec?.log_?.dps : null, gain = app.ref ? app.m.dps / app.ref.m.dps - 1 : 0;
  const specs = [...new Set(list.map(x => x.spec))], cur = list.find(x => x.slug === b.bench), sp = cur?.spec || elite(b);
  $('#head').innerHTML = html`<div class="pick">
    <label>Profession<select id="p-prof">${opts(PROFS.map(p => [p, p]).sort(), b.prof)}</select></label>
    <label>Specialization<select id="p-spec">${opts(specs.map(s => [s, s]), sp)}</select></label>
    <label>Benchmark build<select id="p-build">${opts(list.filter(x => x.spec === sp).sort((x, y) => (y.max || 0) - (x.max || 0)).map(x => [x.slug, `${x.name}, ${x.sub}${x.max ? ' (' + k(x.max) + ')' : ''}`]), b.bench)}</select></label></div>
    <div class="big"><div class="num">${fmt(app.m.dps)}<small>simulated DPS</small></div>
    <div class="facts"><span>${app.horizon ? 'Fixed fight of ' : 'Golem dies after '}<b>${app.m.time.toFixed(1)} s</b></span>
      ${app.ref ? html`<span><b>${(gain >= 0 ? '+' : '') + (gain * 100).toFixed(1)}%</b> against the benchmark rotation, simulated the same way</span>` : html`<span>No benchmark exists for this specialization, so timings come from the wiki</span>`}
      ${real ? html`<span>The recorded benchmark log did <b>${fmt(real)}</b> in game</span>` : app.rec ? html`<span>Timings borrowed from ${app.rec.own ? 'your log' : app.rec.name + ', ' + app.rec.sub}</span>` : ''}</div></div>`;
  $('#p-prof').onchange = e => { const x = app.raw.bench.find(q => q.prof === e.target.value.toLowerCase() && q.log); loadBench(x.slug); };
  $('#p-spec').onchange = e => loadBench(list.filter(x => x.spec === e.target.value).sort((x, y) => (y.log - x.log) || (y.max || 0) - (x.max || 0))[0].slug);
  $('#p-build').onchange = e => loadBench(e.target.value);
}
export function show(t) {
  if (!VIEWS[t]) t = 'rotation'; VIEWS[app.tab][1].leave?.(); app.tab = t; sheet(null);
  $('#tabs').innerHTML = html`${Object.entries(VIEWS).map(([id, [n]]) => html`<button data-t="${id}" ${raw(id === t ? 'aria-current="page"' : '')}>${n}</button>`)}`;
  VIEWS[t][1].render($('#main'));
}
export function sheet(h) { const s = $('#sheet'); s.hidden = !h; if (h) { s.innerHTML = html`<div><button class="sm x" id="sheet-x">Close</button>${h}</div>`; $('#sheet-x').onclick = () => sheet(null); } }
addEventListener('keydown', e => { if (e.key === 'Escape') sheet(null); });
$('#tabs').onclick = e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) { try { history.replaceState(null, '', '#' + t); } catch { /* embedded preview */ } show(t); } };
addEventListener('hashchange', () => app.db && show(location.hash.slice(1)));

export function workers() {
  if (app.workers.length) return app.workers; const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  for (let i = 0; i < n; i++) { const w = new Worker(new URL('../worker.js', import.meta.url), { type: 'module' }); w.postMessage({ type: 'db', raw: app.raw }); app.workers.push(w); } return app.workers;
}
const live = (t, title) => { $('#live').textContent = t; $('#live').title = title || ''; };
async function boot() {
  try {
    app.raw = await loadRaw(p => { $('#bar').style.width = p * 100 + '%'; }); app.db = makeDb(app.raw);
    const s = store.get('session', null); app.tab = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'rotation';
    let ok = false; if (s?.build) try { app.build = s.build; app.env = s.env; app.horizon = s.horizon || 0; app.rec = s.rec ? await bench(s.rec) : await nearest(s.build); app.seq = s.seq; app.dirty = s.dirty; compute(); head(); show(app.tab); ok = true; } catch (e) { console.warn(e); }
    if (!ok) await loadBench(app.raw.bench.filter(x => x.log).sort((a, b) => b.max - a.max)[0].slug);
  } catch (e) { console.error(e); $('#head').innerHTML = html`<p>The database did not load (${e.message}). Reload the page to try again.</p>`; return; }
  live('Checking for balance changes');
  try {
    const r = await refresh(app.raw, live); app.live = r; app.changes = r.changes;
    if (r.state === 'updated') { app.db = makeDb(app.raw); app.workers.forEach(w => w.terminate()); app.workers = []; update(); live(r.changes.length ? `Updated to game build ${r.build}: ${r.changes.length} skills and traits changed` : `Up to date with game build ${r.build}`); } else live(`Up to date with game build ${r.build}`);
  } catch { live(`Skill data from ${app.raw.meta.generated}`, 'The official API could not be reached, so the shipped copy is used.'); }
}
export { METRICS, icon };
boot();
