#!/usr/bin/env node
// .cache/wp/*.html (wiki skill articles) -> data/wiki.json : PvE facts, cast time, recharge and costs per skill id.
import fs from 'node:fs';
import path from 'node:path';
const RAW = process.env.RAW || '.cache';
const FR = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅕': .2, '⅖': .4, '⅗': .6, '⅘': .8, '⅙': 1 / 6, '⅛': .125 };
const ENT = { amp: '&', quot: '"', '#39': "'", '#039': "'", nbsp: ' ', '#160': ' ', '#32': ' ', '#189': '½', '#188': '¼', '#190': '¾', frac12: '½', frac14: '¼', frac34: '¾', lt: '<', gt: '>', '#8212': '—' };
const text = h => h.replace(/<sup>[\s\S]*?<\/sup>/g, '').replace(/<span style="display:none">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/&([#\w]+);/g, (m, e) => ENT[e] ?? (e[0] === '#' ? String.fromCodePoint(+e.slice(1)) : m)).replace(/\s+/g, ' ').trim();
/** "1 ½" / "½" / "1,234.5" -> number */
export const num = s => { if (s === undefined) return undefined; let v = 0, ok = false; const m = s.replace(/,/g, '').match(/\d+(?:\.\d+)?/); if (m) { v = +m[0]; ok = true; } for (const c of s) if (FR[c]) { v += FR[c]; ok = true; } return ok ? +v.toFixed(3) : undefined; };
const pve = h => { const m = h.match(/class="(?:gmvdivinline )?gamemode ([a-z ]+)"/); return !m || m[1].includes('pve'); };
const EFFECT = { Burning: 'Burning', Bleeding: 'Bleeding', Poison: 'Poison', Torment: 'Torment', Confusion: 'Confusion', Vulnerability: 'Vulnerability', Weakness: 'Weakness', Cripple: 'Crippled', Crippled: 'Crippled', Chilled: 'Chilled', Chill: 'Chilled', Immobilize: 'Immobile', Immobile: 'Immobile', Slow: 'Slow', Blindness: 'Blind', Blind: 'Blind', Fear: 'Fear', Taunt: 'Taunt', Might: 'Might', Fury: 'Fury', Quickness: 'Quickness', Alacrity: 'Alacrity', Swiftness: 'Swiftness', Vigor: 'Vigor', Regen: 'Regeneration', Regeneration: 'Regeneration', Protection: 'Protection', Resolution: 'Resolution', Resistance: 'Resistance', Stability: 'Stability', Aegis: 'Aegis' };
const Q = '([\\d.,½¼¾⅓⅔⅕⅖⅗⅘⅙⅛ ]+)';
const R = {
  dmg: new RegExp('^(.*?):? ?(?:\\((\\d+)x\\))? ?:? ?[\\d,]+ ?\\(([\\d.]+)\\)'),
  eff: new RegExp('^(?:(\\d+) )?(?:(.*?) )?(' + Object.keys(EFFECT).join('|') + ') \\( ?' + Q + '[ ]?s ?\\)', ''),
  cc: new RegExp('^(Daze|Stun|Knockdown|Float|Sink|Launch|Knockback|Pull|Fear|Taunt) ?: ?' + Q),
  dur: new RegExp('^((?:[A-Z][\\w-]* )?Duration|Interval|Count Recharge|Evade|Pulse Interval) ?: ?' + Q + ' ?seconds?', 'i'),
  num: /^(Defiance Break|Number of [A-Za-z ]+|Pulses|Maximum Count|Conditions (?:Removed|Converted|Transferred to Foes|Transferred)|Ammunition|Upkeep Cost|Maximum Targets|Range|Radius) ?: ?([\d,]+)/i,
};
export function parse(h) {
  const out = { ids: [...h.matchAll(/data-type="skill" data-id="(\d+)"/g)].map(m => +m[1]), f: [] };
  for (const m of h.matchAll(/v2\/skills\?ids=([\d,]+)/g)) for (const i of m[1].split(',')) if (!out.ids.includes(+i)) out.ids.push(+i);
  const st = h.indexOf('class="statistics" style="float'); if (st < 0) return out;
  const q = h.slice(st), stat = q.slice(q.indexOf('>') + 1, q.indexOf('min-width: 8em'));
  // each number in the statistics box is followed by the icon that says what it is
  let mode = true, rest = stat;
  for (const seg of stat.split(/(?=<div class="gmvdivinline)/)) {
    mode = seg.startsWith('<div class="gmvdivinline') ? pve(seg) : true;
    const parts = seg.split(/<img alt="/); let end = 0;
    for (let i = 1; i < parts.length; i++) {
      const alt = parts[i].slice(0, parts[i].indexOf('"')), v = num(text(i > 1 ? parts[i - 1].replace(/^[^>]*>/, '') : parts[i - 1]).replace(/^.*?(?=[\d½¼¾⅓⅔⅕⅖⅗⅘⅙⅛−-])/, ''));
      if (!mode || v === undefined) continue;
      const k = /Activation/.test(alt) ? 'ct' : /Recharge/.test(alt) ? 'rd' : /Initiative/.test(alt) ? 'ini' : /Energy/.test(alt) ? 'en' : /Upkeep/.test(alt) ? 'up' : /Adrenaline/.test(alt) ? 'adr' : null;
      if (k && out[k] === undefined) out[k] = v;
    }
  }
  for (const m of q.matchAll(/<dd>([\s\S]*?)<\/dd>/g)) {
    if (!pve(m[1])) continue; const t = text(m[1]); let x;
    if ((x = t.match(R.eff))) { out.f.push(['B', EFFECT[x[3]], num(x[4]), +(x[1] || 1), x[2] || '']); continue; }
    if ((x = t.match(R.dmg))) { const n = +(x[2] || 1), lb = x[1].trim(); if (/heal|barrier/i.test(lb)) { out.f.push(['A', /barrier/i.test(lb) ? 'Barrier' : 'Healing', +t.match(/([\d,]+) ?\(/)[1].replace(/,/g, ''), n, lb, +x[3]]); } else out.f.push(['D', n, +(x[3] / n).toFixed(4), lb]); continue; }
    if ((x = t.match(R.cc))) { out.f.push(['T', x[1], num(x[2])]); continue; }
    if ((x = t.match(R.dur))) { out.f.push(['T', x[1], num(x[2])]); continue; }
    if ((x = t.match(R.num))) { out.f.push(['N', x[1].trim(), +x[2].replace(/,/g, '')]); continue; }
    if ((x = t.match(/^Combo Field ?: ?(\w+)/))) out.f.push(['F', x[1]]);
    else if ((x = t.match(/^Combo Finisher ?: ?(?:Physical )?(\w+)(?: ?\((\d+)% chance\))?/))) out.f.push(['CF', x[1], +(x[2] || 100)]);
    else if (/^When |^If |^Level|^Condition:/i.test(t)) out.f.push(['H', t.slice(0, 60)]);
  }
  return out;
}
if (import.meta.url === 'file://' + process.argv[1]) {
  const ix = JSON.parse(fs.readFileSync(path.join(RAW, 'wp.json'))), old = fs.existsSync('data/wiki.json') ? JSON.parse(fs.readFileSync('data/wiki.json')) : {}; let n = 0;
  for (const [name, f] of Object.entries(ix)) { const p = path.join(RAW, f); if (!fs.existsSync(p)) continue; const o = parse(fs.readFileSync(p, 'utf8')); if (!o.ids.length || !(o.f.length || o.ct !== undefined || o.rd !== undefined)) continue; old[name] = o; n++; }
  fs.writeFileSync('data/wiki.json', JSON.stringify(old)); console.log('wiki.json', n, 'parsed', Object.keys(old).length, 'total');
}
