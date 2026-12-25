import { html, raw, $, $$, fmt, k, icon, secs, toast, store } from './dom.js';
import { app, setSeq, sheet, update, workers, METRICS } from './app.js';
import { allowed, readyAt, start, apply, item, pack, unpack } from '../core/optimize.js';
import { lineChart } from './chart.js';
const PX = 62; let run = null, sel = -1;
const HELP = { dps: 'Kill the golem fastest', burst: 'Best average over a short window', cdps: 'Damage from conditions only', bb: 'Crowd control against defiance', hps: 'Outgoing healing', barrier: 'Outgoing barrier', cleanse: 'Conditions removed', boons: 'Boon seconds given' };
const show1 = (key, m) => key === 'cleanse' ? m[key].toFixed(1) : key === 'boons' ? m[key].toFixed(2) : fmt(m[key]);

function timeline() {
  const out = app.Z.out, P = app.P, end = app.Z.kill - 3000, t0 = Math.min(0, out[0]?.[0] || 0), X = t => ((t - t0) / 1000 * PX).toFixed(1), W = (end - t0) / 1000 * PX + 60;
  const ticks = []; for (let s = 0; s * 1000 < end; s += 5) ticks.push(html`<span class="tick" style="left:${X(s * 1000)}px">${s} s</span>`);
  const sets = []; let ws = P.ws0, from = t0; for (const [t, x] of out) if (P.acts[x].c.swap && P.X.W.length > 1) { sets.push([from, t, ws]); from = t; ws ^= 1; } sets.push([from, end, ws]);
  let lastI = -1e9; const cells = out.map(([t, x, dur, step], i) => { const a = P.acts[x], s = app.skill(a.id); if (step) return html`<button data-i="${i}" aria-pressed="${String(i === sel)}" style="left:${X(t)}px;width:${Math.max(18, step / 1000 * PX - 2).toFixed(1)}px" title="${s.n}, ${secs(Math.max(0, t))} s">${icon(s, 48)}<span>${s.n}</span></button>`; const l = Math.max(+X(t), lastI + 36); lastI = l; return html`<button class="i" data-i="${i}" aria-pressed="${String(i === sel)}" style="left:${l}px" title="${s.n}, ${secs(Math.max(0, t))} s">${icon(s, 34)}</button>`; });
  return html`<div class="tl" id="tl" tabindex="0" aria-label="Cast timeline"><div style="width:${W}px">${ticks}${cells}${P.X.W.length > 1 ? sets.map(([a, b, w]) => html`<span class="set ${w ? 'b' : ''}" style="left:${X(a)}px;width:${((b - a) / 1000 * PX - 2).toFixed(1)}px" title="${P.X.W[w]?.join(' / ')}"></span>`) : ''}</div></div>
  ${P.X.W.length > 1 ? html`<div class="key"><span><i style="background:var(--s1)"></i>${P.X.W[0].join(' / ')}</span><span><i style="background:var(--s2)"></i>${P.X.W[1].join(' / ')}</span></div>` : ''}`;
}
function damage() {
  const S = app.Z.S, by = new Map(), T = app.m.time, tot = [...S.by.values()].reduce((a, b) => a + b, 0) || 1;
  for (const [id, v] of S.by) { const o = typeof id === 'number' ? app.skill(id) : { n: id === 'bg' ? 'Pets, procs and food (from the log)' : id }; const e = by.get(o.n) || by.set(o.n, { o, v: 0, c: 0 }).get(o.n); e.v += v; if (typeof id === 'number') e.c += app.Z.out.filter(x => app.P.acts[x[1]].id === id).length; }
  const L = [...by.values()].filter(x => x.v / tot > 0.002).sort((a, b) => b.v - a.v), mx = L[0]?.v || 1;
  return html`<div class="bars">${L.map(x => html`<div title="${fmt(x.v)} damage">${icon(x.o, 32)}<span>${x.o.n}${x.c ? html` <small>${x.c} casts</small>` : ''}</span><i style="width:${(x.v / mx * 100).toFixed(1)}%"></i><span>${k(x.v / T)} <small>${(x.v / tot * 100).toFixed(1)}%</small></span></div>`)}</div>`;
}
export function render(el) {
  const m = app.m, r = app.ref?.m;
  el.innerHTML = html`<section><h2>Rotation</h2>
    <p>Tap a cast to change it. Long bars are casts, small icons above them are instant.</p>${timeline()}
    <div class="row" style="margin-top:12px"><button id="r-undo" class="sm" ${raw(app.undo.length ? '' : 'disabled')}>Undo</button><button id="r-reset" class="sm" ${raw(app.dirty ? '' : 'disabled')}>Back to benchmark</button><button id="r-copy" class="sm">Copy as text</button><button id="r-save" class="sm">Copy build and rotation</button><button id="r-load" class="sm">Paste one</button></div></section>
  <section><h2>Optimize</h2><p>Set how much each result matters. The search starts from the rotation above and only uses casts the recharge, resource and weapon rules allow.</p>
    <div class="w">${Object.entries(METRICS).map(([key, x]) => html`<label for="w-${key}"><span>${x.n} <small>${HELP[key]}</small></span><b>${show1(key, m)}${x.u}</b><input type="range" id="w-${key}" data-k="${key}" min="0" max="100" step="5" value="${app.weights[key] || 0}"></label>`)}</div>
    <div class="grid" style="margin-top:14px"><label>Search time<select id="o-time">${[10, 30, 60, 180, 600].map(t => html`<option value="${t}" ${raw(t === app.time ? 'selected' : '')}>${t < 60 ? t + ' seconds' : t / 60 + (t === 60 ? ' minute' : ' minutes')}</option>`)}</select></label>
    <label>Burst window, seconds<input type="number" id="o-win" min="2" max="60" value="${app.win}"></label><label>Fight<select id="o-hor">${[[0, 'Until the golem dies'], [10, 'First 10 seconds'], [20, 'First 20 seconds'], [30, 'First 30 seconds'], [60, 'First 60 seconds'], [120, '2 minutes'], [180, '3 minutes']].map(([v, t]) => html`<option value="${v}" ${raw(v === app.horizon ? 'selected' : '')}>${t}</option>`)}</select></label></div>
    <div class="row" style="margin-top:14px"><button class="go" id="o-go">Find a better rotation</button><button id="o-stop" hidden>Stop and keep the best</button></div><div class="prog" id="o-prog" hidden><i></i></div><p id="o-txt" role="status"></p></section>
  <section class="two"><div><h2>Where the damage comes from</h2>${damage()}</div><div><h2>Damage over time</h2><div id="r-chart"></div>
    ${r ? html`<h3>Against the benchmark rotation</h3><table><tr><th>Result</th><th class="n">This</th><th class="n">Benchmark</th></tr>${Object.entries(METRICS).filter(([key]) => m[key] > 0 || r[key] > 0).map(([key, x]) => html`<tr><td>${x.n}</td><td class="n">${show1(key, m)}</td><td class="n">${show1(key, r)}</td></tr>`)}</table>` : ''}</div></section>`;
  chart(); bind(el);
}
function chart() {
  const run = ser => ser.map((v, i) => [i - 2, v]).filter(p => p[0] >= 1).map(([t, v]) => [t, v / t]);
  const L = [{ n: 'This rotation', c: 'var(--s1)', d: run(app.Z.S.ser) }]; if (app.ref && app.dirty) L.push({ n: 'Benchmark', c: 'var(--s2)', d: run(app.ref.Z.S.ser) });
  lineChart($('#r-chart'), L, { x: v => v + ' s', y: k, label: 'Average DPS since the start' });
}
/** What could legally be cast right after entry i. */
function options(i) {
  const P = app.P, Z = start(P); for (const it of unpack(P, app.seq.slice(0, i + 1))) apply(P, Z, it, readyAt(P, Z, it[0]));
  return P.acts.map((a, x) => ({ a, x, ok: allowed(P, Z, x), w: Math.max(0, readyAt(P, Z, x) - Z.tn) })).filter(o => o.ok && o.w < 4000).sort((p, q) => p.w - q.w || q.a.val / (q.a.step + 150) - p.a.val / (p.a.step + 150));
}
function edit(i) {
  sel = i; $$('#tl button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.i === i))); const [t, x, , step] = app.Z.out[i], a = app.P.acts[x], s = app.skill(a.id), O = options(i - 1), N = options(i);
  const pal = (l, w) => html`<div class="pal">${l.slice(0, 40).map(o => html`<button data-${w}="${o.x}">${icon(app.skill(o.a.id), 34)}<span>${o.a.n}${o.w > 50 ? html` <small>wait ${secs(o.w)} s</small>` : ''}</span></button>`)}</div>`;
  sheet(html`<div class="row">${icon(s, 48)}<div><h3 style="margin:0">${s.n}</h3><small>Cast ${i + 1} at ${secs(Math.max(0, t))} s${step ? `, takes ${secs(step)} s` : ', instant'}</small></div></div>
    <div class="row" style="margin:12px 0"><button class="sm" id="e-l">Move earlier</button><button class="sm" id="e-r">Move later</button><button class="sm" id="e-d">Remove</button></div>
    <h3>Insert after it</h3>${pal(N, 'ins')}<h3>Replace it with</h3>${pal(O, 'rep')}`);
  const q = app.seq, to = (l, n) => { sel = -1; setSeq(l); const lost = l.length - app.lost; if (lost > 0) toast(`${lost} later ${lost === 1 ? 'cast' : 'casts'} no longer fit and dropped out. Undo brings them back.`); if (n !== undefined && app.Z.out[n]) edit(n); };
  $('#e-d').onclick = () => to(q.filter((_, j) => j !== i)); $('#e-l').onclick = () => { if (!i) return; const l = q.slice(); [l[i - 1], l[i]] = [l[i], l[i - 1]]; to(l, i - 1); }; $('#e-r').onclick = () => { if (i >= q.length - 1) return; const l = q.slice(); [l[i + 1], l[i]] = [l[i], l[i + 1]]; to(l, i + 1); };
  $('#sheet').querySelectorAll('[data-ins],[data-rep]').forEach(b => b.onclick = () => { const l = q.slice(), n = b.dataset.ins !== undefined, it = pack(app.P, [item(app.P, +(b.dataset.ins ?? b.dataset.rep))])[0]; l.splice(n ? i + 1 : i, n ? 0 : 1, it); to(l, n ? i + 1 : i); });
}
export const asText = () => app.Z.out.map(([t, x]) => `${(t / 1000).toFixed(2).padStart(7)}  ${app.P.acts[x].n}`).join('\n');
const copy = async (t, n) => { try { await navigator.clipboard.writeText(t); toast(n); } catch { sheet(html`<h3>Copy this</h3><textarea rows="10" readonly>${t}</textarea>`); $('#sheet textarea').select(); } };
function bind(el) {
  const tl = $('#tl'); tl.onclick = e => { const b = e.target.closest('[data-i]'); if (b) edit(+b.dataset.i); }; if (render.x) tl.scrollLeft = render.x; tl.onscroll = () => render.x = tl.scrollLeft;
  $('#r-undo').onclick = () => { app.seq = app.undo.pop(); app.dirty = app.undo.length > 0; update(); }; $('#r-reset').onclick = () => { app.undo.push(app.seq); app.seq = null; app.dirty = false; update(); };
  $('#r-copy').onclick = () => copy(asText(), 'Rotation copied'); $('#r-save').onclick = () => copy(JSON.stringify({ v: 1, build: app.build, rec: app.rec?.own ? null : app.rec?.slug, env: app.env, seq: app.seq }), 'Build and rotation copied');
  $('#r-load').onclick = () => { sheet(html`<h3>Paste a copied build and rotation</h3><textarea id="pl" rows="6"></textarea><div class="row" style="margin-top:10px"><button class="go" id="pl-go">Load it</button></div>`); $('#pl-go').onclick = async () => { try { const o = JSON.parse($('#pl').value); if (!o.build?.prof) throw 0; const { bench } = await import('./data.js'), { nearest } = await import('./app.js'); app.build = o.build; app.env = o.env || null; app.rec = o.rec ? await bench(o.rec) : await nearest(o.build); app.seq = o.seq; app.dirty = true; app.undo = []; update(); } catch { toast('That is not a build copied from this page'); } }; };
  $$('[data-k]', el).forEach(i => i.oninput = () => { app.weights[i.dataset.k] = +i.value; store.set('weights', app.weights); });
  $('#o-time').onchange = e => { app.time = +e.target.value; store.set('time', app.time); }; $('#o-win').onchange = e => { app.win = Math.max(2, Math.min(60, +e.target.value || 10)); store.set('win', app.win); update(); }; $('#o-hor').onchange = e => { app.horizon = +e.target.value; update(); };
  $('#o-go').onclick = optimize; $('#o-stop').onclick = () => run?.stop(); if (run) paint();
}
function paint(t) { const p = $('#o-prog'); if (!p) return; p.hidden = !run; $('#o-go').disabled = !!run; $('#o-stop').hidden = !run; if (run) { p.firstChild.style.width = run.p * 100 + '%'; $('#o-txt').textContent = run.txt; } else if (t) $('#o-txt').textContent = t; }
/** Parallel annealing in rounds; after each round every thread restarts from the best rotation found. */
export function optimize() {
  const w = Object.fromEntries(Object.entries(app.weights).filter(([, v]) => v > 0)); if (!Object.keys(w).length) { toast('Give at least one result some weight'); return; }
  const W = workers(), rounds = app.time <= 10 ? 2 : app.time <= 60 ? 4 : 8, ms = app.time * 1000 / rounds, key = Math.random(), t0 = Date.now(), before = app.m, first = app.seq.length ? app.seq : null; let best = { score: -1, seq: first }, n = 0, evals = new Map(), done = 0, dead = false, sc = 0;
  const job = { build: app.build, rec: app.rec, env: app.env || {}, horizon: app.horizon, weights: w, win: app.win, ref: app.m.dps > 0 ? app.m : undefined };
  const finish = () => { if (dead) return; dead = true; W.forEach(x => { x.onmessage = null; x.postMessage({ type: 'stop' }); }); run = null; if (best.score > 0 && best.seq) { setSeq(best.seq); const a = app.m, ch = Object.keys(w).map(q => `${METRICS[q].n} ${show1(q, before)} to ${show1(q, a)}`).join(', '); paint(`${ch}. Tried ${fmt(n)} rotations.${a.dps > before.dps * 1.08 ? ' That is an unusually large gain, so it may lean on something the simulator gets wrong. Check it on the golem.' : ''}`); } else paint('No better rotation found.'); };
  run = { p: 0, txt: 'Starting', stop: () => { W.forEach(x => x.postMessage({ type: 'stop' })); finish(); } };
  const round = r => { if (dead) return; done = 0; W.forEach((x, i) => { const base = n; void base; x.onmessage = ({ data: d }) => { if (d.id !== key + r || dead) return; if (d.type === 'error') { console.error(d.stack); toast('Search stopped: ' + d.message); finish(); return; } if (d.type === 'beam') { run.txt = `Building a first rotation: ${d.t.toFixed(0)} s planned`; paint(); return; }
    evals.set(r + '-' + i, d.n); n = [...evals.values()].reduce((a, b) => a + b, 0); if (d.score > sc) { sc = d.score; run.dps = d.dps || run.dps; } run.p = Math.min(1, (Date.now() - t0) / (app.time * 1000)); run.txt = `${fmt(n)} rotations tried. Best so far ${((sc - 1) * 100).toFixed(1)}% better${run.dps ? `, ${fmt(run.dps)} DPS` : ''}`; paint();
    if (d.type === 'done') { if (d.score > best.score) best = d; if (++done === W.length) r + 1 < rounds ? round(r + 1) : finish(); } };
    x.postMessage({ ...job, type: 'opt', id: key + r, seq: best.seq, ms, seed: i + 1 + r * 16, p0: r / rounds, p1: (r + 1) / rounds, T0: 0.002 * (1 + i % 4) }); }); };
  round(0); paint();
}
