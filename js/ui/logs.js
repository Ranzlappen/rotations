import { html, raw, $, icon, fmt, toast, opts } from './dom.js';
import { app, update, loadBench } from './app.js';
import { bench } from './data.js';
import { fromEI, players, reportUrl, compareCasts, idle } from '../core/logs.js';
let D = null, who = 0, L = null, note = '';
export function render(el) {
  el.innerHTML = html`<h2>Compare a golem log</h2><p>Paste a dps.report link, or open the JSON file that Elite Insights writes next to your arcdps log. Nothing is uploaded from here.</p>
    <div class="row"><label style="flex:1 1 260px">dps.report link<input type="text" id="l-u" inputmode="url" placeholder="https://dps.report/..."></label><button class="go" id="l-go" style="align-self:end">Load log</button></div>
    <p><label>Or an Elite Insights JSON file<input type="file" id="l-f" accept=".json,application/json"></label></p><p id="l-n" role="status">${note}</p><div id="l-r"></div>`;
  $('#l-go').onclick = async () => { const u = reportUrl($('#l-u').value); if (!u) return say('That does not look like a dps.report link.'); say('Loading the log'); try { const r = await fetch(u); if (!r.ok) throw new Error('status ' + r.status); take(await r.json()); } catch (e) { say(`The log could not be loaded (${e.message}). Some browsers and embedded previews block it; saving the JSON and opening it as a file always works.`); } };
  $('#l-f').onchange = async e => { try { take(JSON.parse(await e.target.files[0].text())); } catch (x) { say('That file could not be read: ' + x.message); } }; if (D) result();
}
const say = t => { note = t; const e = $('#l-n'); if (e) e.textContent = t; };
function take(d) { if (d.error) throw new Error(d.error); D = d; const p = players(d), m = p.find(x => x.spec === app.P.M.elite); who = (m || p[0])?.i ?? 0; L = fromEI(d, who); say(''); result(); }
function result() {
  const p = players(D), T = app.m.time * 1000, plan = app.Z.out.map(([t, x, d]) => [t, app.P.acts[x].id, d]), R = compareCasts(L.casts, plan, L.dur, T, id => app.skill(id).n), io = idle(L.casts, L.dur), ip = idle(plan, T), cut = L.casts.filter(c => c[3] && c[2] > 100).length, same = p[who]?.spec === app.P.M.elite, fits = same && wields(app.build, used(L.weapons));
  const order = plan.filter(c => c[2] > 50 && c[0] >= -500).slice(0, 25), mine = L.casts.filter(c => c[2] > 50 && !c[3] && c[0] >= -500).slice(0, 25);
  $('#l-r').innerHTML = html`${p.length > 1 ? html`<label>Player<select id="l-p">${opts(p.map(x => [x.i, `${x.name} (${x.spec}, ${fmt(x.dps)})`]), who)}</select></label>` : ''}${fits ? '' : html`<p class="bad">This log is ${p[who]?.spec} with ${[...used(L.weapons)].join(', ')}, but the open build is ${app.P.M.elite || app.build.prof} with ${[...used(app.build.weapons.flat())].join(', ')}.</p><p><button class="go" id="l-fit">Open the build closest to my log</button></p>`}
    <table style="margin-top:14px"><tr><th></th><th class="n">Your log</th><th class="n">Rotation above</th></tr><tr><td>DPS</td><td class="n">${fmt(L.dps)}</td><td class="n">${fmt(app.m.dps)}</td></tr><tr><td>Fight length</td><td class="n">${(L.dur / 1000).toFixed(1)} s</td><td class="n">${app.m.time.toFixed(1)} s</td></tr><tr><td>Time with nothing casting</td><td class="n">${(io * 100).toFixed(1)}%</td><td class="n">${(ip * 100).toFixed(1)}%</td></tr><tr><td>Interrupted casts</td><td class="n">${cut}</td><td class="n">0</td></tr></table>
    <div class="row" style="margin-top:12px"><button class="go" id="l-use">Optimize from my log</button></div><p><small>Uses your own cast times and rotation as the starting point, so the search shows what you can improve with your timing.</small></p>
    <div class="two"><div><h3>Casts, scaled to your fight length</h3><table><tr><th>Skill</th><th class="n">You</th><th class="n">Plan</th><th class="n">Difference</th></tr>${R.filter(r => r.you + r.ref > 1).slice(0, 30).map(r => html`<tr><td><span class="row">${icon(app.skill(r.id), 28)}${r.n}</span></td><td class="n">${r.you}</td><td class="n">${r.want.toFixed(1)}</td><td class="n ${r.d < -0.9 ? 'bad' : ''}">${(r.d > 0 ? '+' : '') + r.d.toFixed(1)}</td></tr>`)}</table></div>
    <div><h3>Opening, side by side</h3><table><tr><th>You</th><th>Plan</th></tr>${order.map((o, i) => html`<tr>${[mine[i], o].map(c => html`<td>${c ? html`<span class="row">${icon(app.skill(c[1]), 28)}<span>${app.skill(c[1]).n} <small>${(c[0] / 1000).toFixed(1)}</small></span></span>` : ''}</td>`)}</tr>`)}</table></div></div>`;
  const s = $('#l-p'); if (s) s.onchange = e => { who = +e.target.value; try { L = fromEI(D, who); result(); } catch (x) { toast(x.message); } };
  const fit = $('#l-fit'); if (fit) fit.onclick = async () => { const x = await closest(p[who]?.spec); if (x) { await loadBench(x.slug); toast(`Opened ${x.name}, ${x.sub}. Adjust the gear in Build if yours differs.`); } else toast('There is no benchmark for this specialization'); };
  $('#l-use').onclick = () => { if (!fits) { toast('Open the build that matches this log first'); return; } app.rec = { slug: 'own', own: 1, name: 'Your log', sub: '', log_: L, build: app.rec?.build, edit: structuredClone(app.build) }; app.seq = null; app.dirty = false; app.undo = []; update(); toast('Your log is now the starting rotation'); };
}
void raw;
const used = w => new Set((w || []).filter(x => x && !/^(2Hand|Unknown)$/.test(x)));
const wields = (b, w) => { const h = used(b.weapons.flat()); return [...w].every(x => h.has(x)); };
/** The benchmark that fits the log best: same specialization, most shared weapons and skills. */
async function closest(spec) { const w = used(L.weapons), ids = new Set(L.casts.map(c => c[1])); let best = null, bs = -1; for (const x of app.raw.bench.filter(x => x.spec === spec)) { const b = (await bench(x.slug)).build, h = used(b.weapons.flat()), s = [...w].filter(q => h.has(q)).length * 3 - [...h].filter(q => !w.has(q)).length * 2 + (b.skills || []).filter(i => ids.has(i)).length; if (s > bs) { bs = s; best = x; } } return best; }
