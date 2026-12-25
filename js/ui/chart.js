import { html, raw } from './dom.js';
const nice = m => { const p = 10 ** Math.floor(Math.log10(m || 1)); for (const x of [1, 2, 2.5, 5, 10]) if (x * p >= m / 4) return x * p; return p * 10; };
/** Line chart with crosshair and tooltip. series: [{n, c, d:[[x,y]]}] */
export function lineChart(el, series, f) {
  const draw = () => {
    const W = el.clientWidth || 320, H = 240, L = 44, R = 10, T = 10, B = 24, all = series.flatMap(s => s.d); if (!all.length) return; const x1 = Math.max(...all.map(p => p[0])), x0 = Math.min(...all.map(p => p[0])), st = nice(Math.max(...all.map(p => p[1]))), y1 = Math.ceil(Math.max(...all.map(p => p[1])) / st) * st;
    const X = v => L + (v - x0) / (x1 - x0 || 1) * (W - L - R), Y = v => H - B - v / y1 * (H - T - B), ys = []; for (let v = 0; v <= y1 + 1e-9; v += st) ys.push(v); const xs = []; for (let v = Math.ceil(x0 / 20) * 20; v <= x1; v += x1 > 140 ? 40 : 20) xs.push(v);
    el.innerHTML = html`<p class="dim" style="margin:0"><small>${f.label}</small></p>${series.length > 1 ? html`<div class="key">${series.map(s => html`<span><i style="background:${s.c}"></i>${s.n}</span>`)}</div>` : ''}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${f.label}">${ys.map(v => html`<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${f.y(v)}</text>`)}${xs.map(v => html`<text x="${X(v)}" y="${H - 6}" text-anchor="middle">${f.x(v)}</text>`)}${series.map(s => html`<path d="M${s.d.map(p => X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('L')}" fill="none" stroke="${s.c}" stroke-width="2" stroke-linejoin="round"/>`)}<line class="cx" y1="${T}" y2="${H - B}" stroke="var(--ink)" visibility="hidden"/></svg><div class="tip" hidden></div></div>`;
    const svg = el.querySelector('svg'), cx = el.querySelector('.cx'), tip = el.querySelector('.tip');
    svg.onpointermove = svg.onpointerdown = e => { const r = svg.getBoundingClientRect(), v = x0 + ((e.clientX - r.left) - L) / (W - L - R) * (x1 - x0), at = Math.round(Math.max(x0, Math.min(x1, v))); cx.setAttribute('x1', X(at)); cx.setAttribute('x2', X(at)); cx.setAttribute('visibility', 'visible'); tip.hidden = false; tip.innerHTML = html`${f.x(at)}${series.map(s => { const p = s.d.reduce((a, b) => Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a); return html`<br>${s.n}: ${f.y(p[1])}`; })}`; const l = X(at) + 10; tip.style.left = (l + tip.offsetWidth > W ? X(at) - tip.offsetWidth - 10 : l) + 'px'; };
    svg.onpointerleave = () => { cx.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  };
  draw(); let w = el.clientWidth; const ro = new ResizeObserver(() => { if (!el.isConnected) return ro.disconnect(); if (el.clientWidth !== w) { w = el.clientWidth; draw(); } }); ro.observe(el);
}
export { raw };
