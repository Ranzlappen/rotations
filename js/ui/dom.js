import { iconUrl } from '../core/normalize.js';
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(s);
const val = v => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : v === false || v === null || v === undefined ? '' : esc(v);
/** Tagged template: every interpolated value is escaped unless it is itself html`…`. */
export const html = (s, ...v) => new Raw(s.reduce((a, x, i) => a + x + (i < v.length ? val(v[i]) : ''), ''));
export const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
export const fmt = n => Math.round(n).toLocaleString('en-US');
export const k = n => n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(2) + 'k' : String(Math.round(n));
export const secs = ms => (ms / 1000).toFixed(ms < 9950 ? 2 : 1);
const abbr = n => (n || '?').replace(/["“”(].*?[)]|["“”]/g, '').split(/[\s-]+/).filter(Boolean).slice(0, 3).map(w => w[0]).join('');
/** Skill/trait/item icon with a lettered fallback for when the image cannot load. */
export const icon = (o, size = 32) => html`<span class="ic" style="--s:${size}px" title="${o?.n || ''}"><b>${abbr(o?.n)}</b>${o?.ic ? html`<img loading="lazy" decoding="async" src="${iconUrl(o.ic)}" alt="" width="${size}" height="${size}">` : ''}</span>`;
document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);
export const opts = (list, sel) => list.map(([v, t]) => html`<option value="${v}" ${raw(String(v) === String(sel) ? 'selected' : '')}>${t}</option>`);
export function toast(t) { let e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3500); }
export const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('gw2rot.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('gw2rot.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
