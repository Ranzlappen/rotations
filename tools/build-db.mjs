#!/usr/bin/env node
// .cache/ (raw) -> data/*.json (compact database shipped with the app)
import fs from 'node:fs';
import path from 'node:path';
import { normSkill, normTrait, normSpec, normProf, strip } from '../js/core/normalize.js';
const RAW = process.env.RAW || '.cache', OUT = 'data';
const J = f => JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8'));
const write = (f, o) => { const s = JSON.stringify(o); fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.writeFileSync(path.join(OUT, f), s); console.log(f, (s.length / 1024).toFixed(0) + ' kB'); };
const median = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(p * b.length))] : 0; };
const dec = s => s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#160;|&nbsp;/g, ' ');

const rawSkills = J('skills.json'), rawItems = J('items.json'), bench = J('bench.json');
const items = new Map(rawItems.map(i => [i.id, i]));

// ---------- 1. measured animation timings from every benchmark log ----------
const T = new Map(), logNames = new Map(), logs = new Map();
for (const b of bench) {
  const f = path.join(RAW, 'logs', b.slug + '.json');
  if (!b.log || !fs.existsSync(f)) continue;
  let d; try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { console.warn('bad log', b.slug); continue; }
  if (!d.players?.length) { console.warn('no player', b.slug); continue; }
  logs.set(b.slug, d);
  for (const r of d.players[0].rotation || []) {
    const sm = d.skillMap['s' + r.id]; if (sm) logNames.set(r.id, { n: sm.name, ic: sm.icon, inst: sm.isInstantCast, proc: sm.isTraitProc || sm.isGearProc || sm.isUnconditionalProc, swap: sm.isSwap });
    let e = T.get(r.id); if (!e) T.set(r.id, e = { bar: [], full: [], dur: [], n: 0 });
    for (const s of r.skills) {
      e.n++;
      const q = s.quickness > 0.9 ? 1 : s.quickness < 0.1 && s.quickness > -0.1 ? 0 : null;
      // Everything is stored in "with quickness" ms, i.e. base / 1.5.
      const k = q === 0 ? 1 / 1.5 : 1;
      if (q === null) continue;
      if (s.expectedCastBarDuration) e.bar.push(s.expectedCastBarDuration * k);
      if (s.expectedReturnControlDuration) e.full.push(s.expectedReturnControlDuration * k);
      if (s.duration > 0 && s.timeGained >= 0) e.dur.push(s.duration * k);
    }
  }
}
const timing = id => {
  const e = T.get(id); if (!e) return null;
  if (!e.dur.length) return e.n ? { q: 0, m: 0, n: e.n } : null;
  const full = e.full.length ? median(e.full) : pct(e.dur, 0.75);
  let bar = e.bar.length ? median(e.bar) : pct(e.dur, 0.1);
  bar = Math.min(bar, full);
  return { q: Math.round(full), m: Math.round(bar), n: e.n };
};

// ---------- 2. wiki cast times ----------
const wiki = new Map();
const PROF = { guardian: 'Guardian', warrior: 'Warrior', engineer: 'Engineer', ranger: 'Ranger', thief: 'Thief', elementalist: 'Elementalist', mesmer: 'Mesmer', necromancer: 'Necromancer', revenant: 'Revenant' };
for (const [f, P] of Object.entries(PROF)) {
  const h = fs.readFileSync(path.join(RAW, 'wl', f + '.html'), 'utf8');
  for (const row of h.split('<tr').slice(1)) {
    const cells = row.split('<td').slice(1); if (cells.length < 4) continue;
    const i = cells.findIndex(c => /<a href="\/wiki\/[^"]+" title="[^"]+">[^<]+<\/a>/.test(c)); if (i < 0) continue;
    const nm = [...cells[i].matchAll(/<a href="\/wiki\/[^"]+" title="[^"]+">([^<]+)<\/a>/g)].pop()?.[1]; if (!nm) continue;
    const cell = cells[i + 1] || '', num = cell.match(/display:none">([\d.]+)</)?.[1] ?? strip('<' + cell).match(/[\d.]+/)?.[0];
    const k = P + '|' + dec(nm).toLowerCase();
    if (!wiki.has(k)) wiki.set(k, num ? +num : 0); // an empty cell on the wiki means instant
  }
}

const wikiPage = new Map(), wikiName = new Map();
if (fs.existsSync('data/wiki.json')) for (const [n, p] of Object.entries(JSON.parse(fs.readFileSync('data/wiki.json')))) { wikiName.set(n.toLowerCase(), p); for (const i of p.ids) if (!wikiPage.has(i)) wikiPage.set(i, p); }

// ---------- 3. skills ----------
const skills = [], apiIds = new Set();
let nWiki = 0, nMeas = 0;
for (const s of rawSkills) {
  const wanted = s.professions?.length || T.has(s.id) || s.categories?.length;
  if (!wanted) continue;
  const o = normSkill(s); apiIds.add(s.id);
  const t = timing(s.id); if (t) { o.tm = t; nMeas++; }
  const w = o.pr && o.pr !== '*' ? wiki.get(o.pr + '|' + s.name.toLowerCase()) : undefined;
  if (w !== undefined) { o.ct = w; nWiki++; }
  const p = wikiPage.get(s.id);
  if (p) { // the article separates game modes, so its hits, conditions and recharge win over the API's
    if (p.ct !== undefined) o.ct = p.ct;
    const base = [], alt = []; let cond = false; for (const x of p.f) { if (x[0] === 'H') { cond = true; continue; } if (x[0] === 'D' || x[0] === 'B') (cond ? alt : base).push(x[0] === 'B' ? x.slice(0, 4) : x); else if (x[0] === 'N' && /Defiance/.test(x[1]) && !(o.f || []).some(y => y && y[0] === 'N' && /Defiance/.test(y[1]))) (o.f ||= []).push(x); }
    if (base.length || alt.length) o.w = base.length ? base : alt;
    const r = (o.f || []).find(x => x && x[0] === 'R')?.[1]; if (p.rd !== undefined && p.rd !== r) o.rd = p.rd;
    if (p.en !== undefined && !o.cost) o.cost = p.en; if (p.up !== undefined) o.up = p.up; if (p.ini !== undefined && !o.ini) o.ini = p.ini;
  }
  skills.push(o);
}
for (const [id, v] of logNames) if (!apiIds.has(id)) {
  const o = { id, n: v.n, log: 1 }; const t = timing(id); if (t) o.tm = t;
  if (v.proc || v.inst) o.proc = v.proc ? 1 : 2; if (v.swap) o.swap = 1;
  const p = wikiPage.get(id) || wikiName.get(v.n.toLowerCase()) || wikiName.get(v.n.replace(/ \(.*\)$/, '').toLowerCase()); if (p && !v.proc && !v.swap) { const w = p.f.filter(x => x[0] === 'D' || x[0] === 'B').map(x => x[0] === 'B' ? x.slice(0, 4) : x); if (w.length) o.w = w; if (p.ct !== undefined) o.ct = p.ct; const f = p.f.filter(x => 'NTFC'.includes(x[0][0]) && x[0] !== 'CF' || x[0] === 'CF'); if (f.length) o.f = f; if (p.rd) o.rd = p.rd; }
  if (v.ic?.includes('render.guildwars2.com/file/')) o.ic = v.ic.split('/file/')[1].replace('.png', '');
  skills.push(o);
}
console.log('skills', skills.length, 'wiki cast times', nWiki, 'measured', nMeas);

// ---------- 4. gear ----------
const ATTR = { Power: 'pow', Precision: 'pre', Toughness: 'tou', Vitality: 'vit', CritDamage: 'fer', ConditionDamage: 'cd', ConditionDuration: 'exp', BoonDuration: 'con', Healing: 'heal' };
const stats = {};
for (const s of J('itemstats.json')) {
  if (!s.name || !s.attributes.length) continue;
  const a = Object.fromEntries(s.attributes.map(x => [ATTR[x.attribute] || x.attribute, [x.multiplier, x.value]]));
  const maj = Math.max(...s.attributes.map(x => x.multiplier));
  // Two families exist: exotic/ascended trinket style (+flat) and multiplier-only. Keep both ids, expose one per name.
  stats[s.id] = { n: strip(s.name), a, maj };
}
const upgr = (t, pred = () => true) => rawItems.filter(i => i.type === 'UpgradeComponent' && i.details?.type === t && pred(i));
const usedIds = new Set();
for (const b of bench) for (const m of fs.readFileSync(path.join(RAW, 'builds', b.slug + '.html'), 'utf8').matchAll(/data-armory-(?:ids|\d+-upgrades)="(\d+)(?:,(\d+))?"/g)) { usedIds.add(+m[1]); if (m[2]) usedIds.add(+m[2]); }
// Several item ids can share one name; keep one canonical id and remember the rest as aliases.
const alias = {};
const uniq = a => { const g = new Map(); for (const x of a) (g.get(x.n) || g.set(x.n, []).get(x.n)).push(x); return [...g.values()].map(v => { const c = v.find(x => usedIds.has(x.id)) || v[0]; for (const x of v) if (x !== c) alias[x.id] = c.id; return c; }); };
const ic = i => i.icon?.split('/file/')[1]?.replace('.png', '');
const runes = uniq(upgr('Rune', i => /^Superior/.test(i.name) && i.details.bonuses).map(i => ({ id: i.id, n: i.name.replace('Superior Rune of ', '').replace(/^the /, ''), b: i.details.bonuses.map(strip), ic: ic(i) })));
const sigils = uniq(upgr('Sigil', i => /^Superior/.test(i.name)).map(i => ({ id: i.id, n: i.name.replace('Superior Sigil of ', '').replace(/^the /, ''), d: strip(i.details.infix_upgrade?.buff?.description), ic: ic(i) })));
const relics = uniq(rawItems.filter(i => i.type === 'Relic').map(i => ({ id: i.id, n: i.name.replace(/^Relic of (the )?/, ''), d: strip(i.description), ic: ic(i) })));
const FEAST = { // ascended feasts: the API omits their effect text, values from the item pages on the wiki
  91805: '66% Chance to Steal Life on Critical Hit\n+100 Power\n+70 Ferocity', 91878: '66% Chance to Steal Life on Critical Hit\n+100 Condition Damage\n+70 Expertise',
  91876: '66% Chance to Steal Life on Critical Hit\n+100 Expertise\n+70 Condition Damage', 91709: '66% Chance to Steal Life on Critical Hit\n+100 Power\n+70 Precision', 91804: '66% Chance to Steal Life on Critical Hit\n+45 to All Attributes' };
const good = /Power|Precision|Ferocity|Condition|Expertise|Concentration|Healing|Boon|Duration|All Attributes|Toughness|Vitality/;
const cons = t => rawItems.filter(i => i.type === 'Consumable' && i.details?.type === t && i.level >= 75 && (FEAST[i.id] || good.test(i.details.description || '')))
  .map(i => ({ id: i.id, n: i.name, d: (FEAST[i.id] || i.details.description).replace(/\n?\+\d+% (Experience|Karma|All Exp|Magic|Gold|WXP)[^\n]*/g, ''), ic: ic(i) }));
const dedupe = a => [...new Map(a.map(x => [x.d, x]).reverse()).values()];
const keepUsed = a => { const d = dedupe(a), s = new Set(d.map(x => x.id)); return [...d, ...a.filter(x => usedIds.has(x.id) && !s.has(x.id))]; };
const SLOT_BUDGET = {}; // attribute_adjustment for ascended pieces
for (const i of rawItems) if (i.rarity === 'Ascended' && i.level === 80 && i.details?.attribute_adjustment) {
  const k = ['Armor', 'Trinket', 'Weapon'].includes(i.type) ? i.details.type : i.type; (SLOT_BUDGET[k] ||= {})[i.details.attribute_adjustment] = ((SLOT_BUDGET[k] ||= {})[i.details.attribute_adjustment] || 0) + 1;
}
const budget = Object.fromEntries(Object.entries(SLOT_BUDGET).map(([k, v]) => [k, +Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
const infusions = { 39620: { pow: 5 }, 39619: { cd: 5 }, 39621: { pre: 5 }, 85971: { exp: 5 } };
write('gear.json', { stats, runes, sigils, relics, food: keepUsed(cons('Food')), util: keepUsed(cons('Utility')), budget, alias });

// ---------- 5. benchmark builds + logs ----------
const TWO = new Set(['Greatsword', 'Hammer', 'LongBow', 'Rifle', 'ShortBow', 'Staff', 'Harpoon']);
const WN = { LongBow: 'Longbow', ShortBow: 'Shortbow', Harpoon: 'Spear' };
const SLOTS = ['Helm', 'Shoulders', 'Coat', 'Gloves', 'Leggings', 'Boots'];
const BOONS = new Set(['Might', 'Fury', 'Quickness', 'Alacrity', 'Swiftness', 'Vigor', 'Regeneration', 'Protection', 'Resolution', 'Resistance', 'Stability', 'Aegis']);
const specs = new Map(J('specializations.json').map(s => [s.id, s]));
const index = [];
for (const b of bench) {
  const h = fs.readFileSync(path.join(RAW, 'builds', b.slug + '.html'), 'utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
  const emb = [...h.matchAll(/<div[^>]*?data-armory-embed="([a-z]+)"([^>]*)>/g)].map(m => [m[1], Object.fromEntries([...m[2].matchAll(/data-armory-([a-z0-9-]+)=("[^"]*"|'[^']*')/g)].map(x => [x[1], x[2].slice(1, -1)]))]);
  const build = { specs: [], gear: {}, weapons: [], sigils: [], infusions: [], skills: [] };
  let cur = null, acc = 0, ring = 0;
  for (const [k, a] of emb) {
    const id = +(a.ids || '').split(',')[0];
    if (k === 'specializations' && specs.has(id) && !build.specs.some(s => s[0] === id) && build.specs.length < 3) build.specs.push([id, (a[id + '-traits'] || '').split(',').map(Number)]);
    if (k === 'skills' && !a['inline-text'] && (a.ids || '').split(',').length >= 5 && !build.skills.length) build.skills = a.ids.split(',').map(Number);
    if (k !== 'items') continue;
    const it = items.get(id); if (!it) continue;
    const st = +a[id + '-stat'] || 0, up = (a[id + '-upgrades'] || '').split(',').filter(Boolean).map(Number), ty = it.details?.type;
    if (it.type === 'Armor' && st && !build.gear[ty]) { build.gear[ty] = st; if (up[0]) build.rune ??= up[0]; }
    else if (it.type === 'Back' && st) build.gear.Back ??= st;
    else if (it.type === 'Trinket' && st) { const s = ty === 'Amulet' ? 'Amulet' : ty === 'Ring' ? 'Ring' + (++ring) : 'Accessory' + (++acc); if (!build.gear[s] && (ring <= 2 && acc <= 2)) build.gear[s] = st; }
    else if (it.type === 'Weapon' && st && build.weapons.length + (cur ? 0 : 0) <= 2) {
      const w = WN[ty] || ty;
      if (TWO.has(ty)) { if (build.weapons.length < 2) { build.weapons.push([w]); build.sigils.push(up); (build.gear.w ||= []).push([st]); } cur = null; }
      else if (cur) { cur.w.push(w); cur.s.push(...up); cur.g.push(st); cur = null; }
      else if (build.weapons.length < 2) { cur = { w: [w], s: [...up], g: [st] }; build.weapons.push(cur.w); build.sigils.push(cur.s); (build.gear.w ||= []).push(cur.g); }
    }
    else if (it.type === 'Relic') build.relic ??= id;
    else if (ty === 'Food') build.food ??= id;
    else if (ty === 'Utility') build.util ??= id;
    else if (it.type === 'UpgradeComponent' && ty === 'Default' && !build.infusions.includes(id)) build.infusions.push(id);
  }
  const panel = {}; const txt = dec(h.slice(h.indexOf('>Attributes') , h.indexOf('Average and Max Benchmark')).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  for (const k of ['Power', 'Toughness', 'Vitality', 'Precision', 'Ferocity', 'Condition Damage', 'Healing Power', 'Expertise', 'Concentration', 'Critical Chance', 'Condition Duration', 'Boon Duration']) { const m = txt.match(new RegExp('(?:^|\\s)' + k + ' ([\\d.,]+)%?')); if (m) panel[k] = +m[1].replace(',', ''); }
  const rec = { slug: b.slug, name: b.name, sub: b.sub, spec: b.spec, prof: b.slug.split('__')[0], url: 'https://snowcrows.com' + b.url, log: b.log, max: b.max, avg: b.avg, panel, build };
  const d = logs.get(b.slug);
  if (d) {
    const p = d.players[0], tg = d.targets[0], ph = d.phases[0];
    const nm = id => d.skillMap['s' + id]?.name || d.buffMap['b' + id]?.name || String(id);
    const up = {}, self = {};
    for (const x of p.buffUptimes || []) { const n = d.buffMap['b' + x.id]?.name, u = x.buffData[0]; if (n && u.uptime > 0.05) (BOONS.has(n) ? up : self)[n] = [+u.uptime.toFixed(2), +(u.presence || 0).toFixed(1), +(u.generated?.[p.name] || 0).toFixed(2)]; }
    const tc = {}; for (const x of tg.buffs || []) { const n = d.buffMap['b' + x.id]?.name, u = x.buffData[0]; if (n && u.uptime > 0.01) tc[n] = [+u.uptime.toFixed(2), +(u.generated?.[p.name] || 0).toFixed(2)]; }
    const casts = (p.rotation || []).flatMap(r => r.skills.map(s => [s.castTime, r.id, s.duration, s.timeGained < 0 ? 1 : 0])).sort((x, y) => x[0] - y[0]);
    const minions = (p.minions || []).map(m => ({ n: m.name, dist: (m.totalDamageDist?.[0] || []).filter(x => x.totalDamage > 0).map(x => [x.id, nm(x.id), x.totalDamage, x.connectedHits ?? x.hits, x.indirectDamage ? 1 : 0]) }));
    rec.log_ = {
      dur: ph.end - ph.start, start: ph.start, build: d.gW2Build, dps: p.dpsTargets?.[0]?.[0]?.dps ?? p.dpsAll[0].dps, pdps: p.dpsTargets?.[0]?.[0]?.powerDps, cdps: p.dpsTargets?.[0]?.[0]?.condiDps, hp: tg.totalHealth, tou: tg.toughness, bb: p.dpsAll[0].breakbarDamage,
      weapons: p.weapons, boons: up, self, tc, casts, minions,
      dist: p.totalDamageDist[0].filter(x => x.totalDamage > 0 || x.hits).map(x => [x.id, nm(x.id), x.totalDamage, x.connectedHits ?? x.hits, x.indirectDamage ? 1 : 0, x.crit || 0]),
      mods: (p.damageModifiersTarget?.[0] || p.damageModifiers || []).map(m => { const x = m.damageModifiers[0], q = d.damageModMap['d' + m.id] || {}; return [q.name, strip((q.description || '').replace(/<br>/g, '; ')), x.totalHitCount ? +(x.hitCount / x.totalHitCount).toFixed(3) : 0, Math.round(x.damageGain)]; }),
    };
  }
  index.push({ slug: b.slug, name: b.name, sub: b.sub, spec: b.spec, prof: rec.prof, max: b.max, avg: b.avg, log: !!d });
  fs.mkdirSync('data/bench', { recursive: true }); fs.writeFileSync(`data/bench/${b.slug}.json`, JSON.stringify(rec));
}
write('bench.json', index);
write('skills.json', skills);
write('traits.json', J('traits.json').map(normTrait));
write('specs.json', J('specializations.json').map(normSpec));
write('profs.json', J('professions.json').map(normProf));
write('legends.json', J('legends.json'));
write('meta.json', { gw2Build: J('build.json').id, generated: new Date().toISOString().slice(0, 10), skills: skills.length, wikiCastTimes: nWiki, measured: nMeas, logs: logs.size });
