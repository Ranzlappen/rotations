// Rhythm trainer: shows the rotation as a note track and grades your key presses.
// It only listens to this page and never sends input anywhere.
import { html, raw, $, $$, store, toast, icon } from './dom.js';
import { app } from './app.js';
import { iconUrl } from '../core/normalize.js';
const DEF = { Weapon_1: '1', Weapon_2: '2', Weapon_3: '3', Weapon_4: '4', Weapon_5: '5', Heal: '6', Utility_1: '7', Utility_2: '8', Utility_3: '9', Elite: '0', Profession_1: 'f1', Profession_2: 'f2', Profession_3: 'f3', Profession_4: 'f4', Profession_5: 'f5', Swap: '`', Dodge: 'v' };
const NAME = { Weapon_1: 'Weapon 1', Weapon_2: 'Weapon 2', Weapon_3: 'Weapon 3', Weapon_4: 'Weapon 4', Weapon_5: 'Weapon 5', Heal: 'Heal', Utility_1: 'Utility 1', Utility_2: 'Utility 2', Utility_3: 'Utility 3', Elite: 'Elite', Profession_1: 'F1', Profession_2: 'F2', Profession_3: 'F3', Profession_4: 'F4', Profession_5: 'F5', Swap: 'Swap', Dodge: 'Dodge' };
let keys = { ...DEF, ...store.get('keys', {}) }, speed = store.get('speed', 0.6), G = null, raf = 0, imgs = new Map(), pip = null;
export function slot(a) {
  const s = app.skill(a.id); if (a.c.swap) return 'Swap'; if (/^Dodge$/.test(s.n)) return 'Dodge'; const sl = s.sl || '', b = app.build; if (sl === 'Utility') { const u = b.skills.filter(id => app.db.skills.get(id)?.sl === 'Utility'), i = u.findIndex(id => id === s.id || app.db.skills.get(id)?.n === s.n || app.db.skills.get(id)?.flip === s.id); return i < 0 ? null : 'Utility_' + (i + 1); }
  if (/^Downed_/.test(sl)) return sl.replace('Downed', 'Weapon'); if (/^Toolbelt$/.test(sl)) return 'Profession_1'; return NAME[sl] ? sl : null;
}
const notes = () => app.Z.out.map(([t, x, dur, step]) => { const a = app.P.acts[x], s = slot(a); return { t: Math.max(0, t), s, a, dur: step, sk: app.skill(a.id), auto: s === 'Weapon_1' }; }).filter(n => n.s);
export function render(el) {
  const used = [...new Set(notes().map(n => n.s))].sort((a, b) => Object.keys(NAME).indexOf(a) - Object.keys(NAME).indexOf(b));
  el.innerHTML = html`<h2>Practice this rotation</h2><p>Press each key as its icon reaches the line. Start slow, then raise the speed. Auto-attacks count as optional.</p>
    <div id="p-host"><div class="stage" id="p-stage"><canvas id="p-c"></canvas><div class="pads" id="p-pads">${used.map(s => html`<button data-s="${s}">${keys[s].toUpperCase()}</button>`)}</div></div></div>
    <div class="row" style="margin-top:12px"><button class="go" id="p-go">Start</button>${'documentPictureInPicture' in window ? html`<button id="p-pip">Float above the game</button>` : ''}<label style="flex:1 1 200px">Speed: <span id="p-sv">${Math.round(speed * 100)}%</span><input type="range" id="p-sp" min="30" max="110" step="5" value="${speed * 100}"></label></div>
    <p id="p-r" role="status"></p>
    <h3>Your keys</h3><div class="keys">${Object.keys(NAME).map(s => html`<label>${NAME[s]}<input type="text" readonly id="k-${s}" data-key="${s}" value="${keys[s].toUpperCase()}"></label>`)}</div><p><small>Tap a box, then press the key you use in game. Some browsers keep F-keys for themselves.</small></p>
    <h3>On the real golem</h3><p>Use “Float above the game” in Chrome or Edge with the game in windowed fullscreen: the track stays on top and shows what to press next, while you press the keys. This tool does not press keys in the game for you. ArenaNet allows one action per key press, and playing a rotation automatically can get an account banned.</p>`;
  $('#p-go').onclick = () => G ? stop(true) : begin(); $('#p-sp').oninput = e => { speed = +e.target.value / 100; $('#p-sv').textContent = e.target.value + '%'; store.set('speed', speed); if (G) { const n = now(); G.t0 = performance.now() - n / speed; } };
  $$('[data-key]', el).forEach(i => i.onkeydown = e => { if (e.key === 'Tab') return; e.preventDefault(); keys[i.dataset.key] = e.key.toLowerCase(); i.value = e.key.toUpperCase(); store.set('keys', keys); $(`[data-s="${i.dataset.key}"]`)?.replaceChildren(e.key.toUpperCase()); });
  $('#p-pads').onpointerdown = e => { const s = e.target.closest('[data-s]')?.dataset.s; if (s) hit(s); }; const pb = $('#p-pip'); if (pb) pb.onclick = float; G = null; draw(0);
}
async function float() { try { pip = await documentPictureInPicture.requestWindow({ width: 520, height: 300 }); for (const l of $$('link[rel=stylesheet]')) pip.document.head.append(l.cloneNode()); pip.document.body.style.padding = 0; pip.document.body.append($('#p-stage')); pip.addEventListener('keydown', onKey); pip.addEventListener('pagehide', () => { $('#p-host')?.append(pip.document.querySelector('#p-stage')); pip = null; }); } catch (e) { toast('The floating window could not open: ' + e.message); } }
const el = q => $(q) || pip?.document.querySelector(q), now = () => (performance.now() - G.t0) * speed - 3000 * speed;
function begin() { G = { n: notes(), t0: performance.now(), hits: [], miss: 0, wrong: 0, i: 0 }; el('#p-go').textContent = 'Stop'; $('#p-r').textContent = ''; loop(); }
function stop(show) { cancelAnimationFrame(raf); const g = G; G = null; const b = $('#p-go'); if (b) b.textContent = 'Start'; if (show && g && $('#p-r')) { const ok = g.hits.length, avg = ok ? g.hits.reduce((a, b) => a + b, 0) / ok : 0, tot = ok + g.miss, good = g.hits.filter(d => Math.abs(d) <= 120).length; $('#p-r').textContent = tot ? `Hit ${ok} of ${tot} casts, ${good} within 0.12 s. ${!ok ? 'Try a lower speed' : Math.abs(avg) < 25 ? 'Your timing is centred' : `On average ${Math.abs(avg / 1000).toFixed(2)} s ${avg > 0 ? 'late' : 'early'}`}. ${g.wrong} wrong ${g.wrong === 1 ? 'press' : 'presses'}.` : ''; } }
function hit(s) { if (!G) return; const t = now(), w = 350 * speed; let b = null; for (const n of G.n) { if (n.done || n.s !== s) continue; const d = t - n.t; if (d < -w) break; if (Math.abs(d) <= w && (!b || Math.abs(d) < Math.abs(t - b.t))) b = n; } if (b) { b.done = 1; b.d = (t - b.t) / speed; G.hits.push(b.d); } else if (s !== 'Weapon_1') { G.wrong++; G.flash = performance.now(); } }
function onKey(e) { if (!G || e.repeat || e.target?.dataset?.key) return; const s = Object.keys(keys).find(q => keys[q] === e.key.toLowerCase()); if (s) { e.preventDefault(); hit(s); } }
addEventListener('keydown', onKey);
function loop() { if (!G) return; const t = now(); for (const n of G.n) if (!n.done && !n.lost && t - n.t > 350 * speed) { n.lost = 1; if (!n.auto) G.miss++; } draw(t); if (t > (G.n.at(-1)?.t || 0) + 1500) return stop(true); raf = requestAnimationFrame(loop); }
const img = s => { if (!s.ic) return null; let i = imgs.get(s.ic); if (!i) { i = new Image(); i.src = iconUrl(s.ic); imgs.set(s.ic, i); } return i.complete && i.naturalWidth ? i : null; };
function draw(t) {
  const c = el('#p-c'); if (!c) return; const r = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight; if (c.width !== W * r) { c.width = W * r; c.height = H * r; } const x = c.getContext('2d'); x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, W, H);
  const L = 70, px = Math.max(90, W / 6.5), S = 50, ns = G?.n || notes(); x.fillStyle = '#ffffff14'; x.fillRect(0, 118, W, S + 12); x.fillStyle = G?.flash > performance.now() - 150 ? '#ff5a5f' : '#fff'; x.fillRect(L - 2, 20, 4, H - 36); x.font = '700 15px "Sofia Sans Condensed",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; let next = null, li = -1e9;
  for (const n of ns) { const X = L + (n.t - t) / 1000 * px; if (X < -px || X > W + 60) { if (X > W + 60) break; continue; } if (!next && n.t > t - 60 && !n.done) next = n; const inst = !n.dur, y = inst ? 52 : 124, s = inst ? 40 : S, q = inst ? Math.max(X, li + 44) : X; if (inst) li = q; x.globalAlpha = n.lost && !n.auto ? 0.3 : n.done ? 0.35 : n.auto ? 0.75 : 1; if (!inst) { x.fillStyle = '#6a4a40'; x.fillRect(X, y, Math.max(4, n.dur / 1000 * px - 3), s); }
    const im = img(n.sk); if (im) x.drawImage(im, q - (inst ? s / 2 : 0), y, s, s); else { x.fillStyle = '#8a6153'; x.fillRect(q - (inst ? s / 2 : 0), y, s, s); } const cx = q + (inst ? 0 : s / 2); x.fillStyle = n.done ? '#5fd6a8' : n.lost && !n.auto ? '#ff7a7f' : '#fff'; x.fillText(keys[n.s].toUpperCase(), cx, y - 11); x.globalAlpha = 1; }
  x.textAlign = 'left'; x.fillStyle = '#fff'; x.font = '600 18px "Instrument Sans",sans-serif'; x.fillText(t < 0 && G ? `Starting in ${Math.ceil(-t / 1000 / speed)}` : next ? `${next.sk.n}` : '', 14, H - 22); x.textAlign = 'right'; x.fillText(`${Math.max(0, t / 1000).toFixed(1)} s`, W - 14, H - 22);
}
export function leave() { stop(false); pip?.close(); }
void raw; void icon;
