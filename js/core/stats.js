// Character attributes from gear, upgrades, consumables and infusions.
export const A = ['pow', 'pre', 'tou', 'vit', 'fer', 'cd', 'exp', 'con', 'heal'];
export const ATTR_NAME = { pow: 'Power', pre: 'Precision', tou: 'Toughness', vit: 'Vitality', fer: 'Ferocity', cd: 'Condition Damage', exp: 'Expertise', con: 'Concentration', heal: 'Healing Power' };
const WORD = { Power: 'pow', Precision: 'pre', Toughness: 'tou', Vitality: 'vit', Ferocity: 'fer', 'Condition Damage': 'cd', Expertise: 'exp', Concentration: 'con', 'Healing Power': 'heal', Healing: 'heal' };
export const API_ATTR = { Power: 'pow', Precision: 'pre', Toughness: 'tou', Vitality: 'vit', CritDamage: 'fer', Ferocity: 'fer', ConditionDamage: 'cd', ConditionDuration: 'exp', Expertise: 'exp', BoonDuration: 'con', Concentration: 'con', Healing: 'heal', HealingPower: 'heal' };
export const ARMOR = ['Helm', 'Shoulders', 'Coat', 'Gloves', 'Leggings', 'Boots'];
export const TRINKET = ['Back', 'Accessory1', 'Accessory2', 'Amulet', 'Ring1', 'Ring2'];
export const SLOTS = [...ARMOR, ...TRINKET];
export const TWO_HANDED = new Set(['Greatsword', 'Hammer', 'Longbow', 'Rifle', 'Shortbow', 'Staff', 'Spear']);
export const WEAPON_STR = { Axe: 1000, Dagger: 1000, Mace: 1000, Pistol: 1000, Scepter: 1000, Sword: 1000, Focus: 900, Shield: 900, Torch: 900, Warhorn: 900, Greatsword: 1100, Hammer: 1100, Longbow: 1050, Rifle: 1150, Shortbow: 1000, Staff: 1100, Spear: 1000 };
export const UTIL_STR = 690.5, KIT_STR = 968.5;
const DEFENSE = { light: 967, medium: 1118, heavy: 1271 };
const WEIGHT = { Guardian: 'heavy', Warrior: 'heavy', Revenant: 'heavy', Engineer: 'medium', Ranger: 'medium', Thief: 'medium', Elementalist: 'light', Mesmer: 'light', Necromancer: 'light' };
const BASE_HP = { Warrior: 9212, Necromancer: 9212, Revenant: 5922, Engineer: 5922, Ranger: 5922, Mesmer: 5922, Guardian: 1645, Thief: 1645, Elementalist: 1645 };
const budgetKey = s => s.replace(/\d$/, '');

/** Index stat prefixes by name: armour/weapon variant (no flat part) and trinket variant (flat part). */
export function statIndex(gear) {
  if (gear._si) return gear._si;
  const by = {};
  for (const [id, s] of Object.entries(gear.stats)) {
    const flat = Object.values(s.a).some(v => v[1] > 0), big = Math.max(...Object.values(s.a).map(v => v[0])) > 0.1;
    const e = by[s.n] ||= {}; if (!big) continue;
    if (flat) e.trk ??= s.a; else e.arm ??= s.a;
  }
  for (const [k, e] of Object.entries(by)) { if (!e.arm && !e.trk) { delete by[k]; continue; } e.arm ??= Object.fromEntries(Object.entries(e.trk).map(([a, v]) => [a, [v[0], 0]])); e.trk ??= e.arm; }
  return gear._si = by;
}
export function parseBonus(text, out) {
  for (const raw of text.split(/\n/)) {
    const line = raw.trim(); let m;
    if (/\bfor \d+ seconds|\bon kill|health (?:is )?below|\bincoming\b/i.test(line)) continue; // temporary or situational, never a panel stat
    if ((m = line.match(/^\+([\d.]+) to All (?:Attributes|Stats)/i))) for (const k of A) out[k] = (out[k] || 0) + +m[1];
    else if ((m = line.match(/^\+([\d.]+)%? (Power|Precision|Toughness|Vitality|Ferocity|Condition Damage|Expertise|Concentration|Healing Power|Healing)\b(?! Duration)/)) && !/%/.test(line.slice(0, m[0].length))) out[WORD[m[2]]] = (out[WORD[m[2]]] || 0) + +m[1];
    else if ((m = line.match(/^Gain ([\d.]+) (Power|Precision|Ferocity|Condition Damage|Expertise|Concentration|Healing Power) When Health (?:is )?above/i))) out[WORD[m[2]]] = (out[WORD[m[2]]] || 0) + +m[1]; // golem tests run at full health
    else if ((m = line.match(/^Gain (.+?) Equal to ([\d.]+)% of Your (.+?)$/i))) { const a = WORD[m[1]], b = WORD[m[3]]; if (a && b) (out.conv ||= []).push([b, a, +m[2] / 100]); }
    else if ((m = line.match(/([\d.]+)%?.*?(Bleeding|Burning|Poison|Torment|Confusion|Vulnerability|Weakness|Chill|Cripple|Might|Fury|Quickness|Alacrity|Regeneration|Protection|Swiftness|Vigor)\w* Duration/i))) { const k = 'dur_' + m[2][0].toUpperCase() + m[2].slice(1).toLowerCase(); out[k] = (out[k] || 0) + +m[1] / 100; }
    else if ((m = line.match(/Inflicted (\w+) Duration: ([\d.]+)%/i))) { const k = 'dur_' + m[1]; out[k] = (out[k] || 0) + +m[2] / 100; }
    else if ((m = line.match(/\+([\d.]+)% (?:Condition Duration)/i))) out.condDur = (out.condDur || 0) + +m[1] / 100;
    else if ((m = line.match(/\+([\d.]+)% (?:Boon Duration)/i))) out.boonDur = (out.boonDur || 0) + +m[1] / 100;
    else if ((m = line.match(/\+([\d.]+)% Critical Chance/i))) out.crit = (out.crit || 0) + +m[1] / 100;
    else if ((m = line.match(/\+([\d.]+)% Max(?:imum)? Health/i))) out.hpPct = (out.hpPct || 0) + +m[1] / 100;
  }
  return out;
}
const find = (list, id) => list.find(x => x.id === id);

/** 297 vitality = jade bot core as shown on every benchmark attribute panel. */
/** Gear-only attributes for a weapon set. `gear` maps slot -> stat name. */
export function gearStats(b, G, set = 0) {
  const o = { pow: 1000, pre: 1000, tou: 1000, vit: 1000 + (b.jade === false ? 0 : 297), fer: 0, cd: 0, exp: 0, con: 0, heal: 0 }, si = statIndex(G);
  const add = (n, adj, kind) => { const e = si[n]; if (!e) return; for (const [k, [m, v]] of Object.entries(e[kind])) if (k in o) o[k] += Math.round(adj * m + v); };
  for (const s of ARMOR) add(b.gear[s], G.budget[budgetKey(s)], 'arm');
  for (const s of TRINKET) add(b.gear[s], G.budget[budgetKey(s)], 'trk');
  const W = b.weapons[set] || b.weapons[0] || [], ws = b.weaponStats?.[set] || b.weaponStats?.[0] || [];
  W.forEach((w, i) => add(ws[i] || ws[0] || b.gear.Coat, TWO_HANDED.has(w) ? 717.024 : 358.512, 'arm'));
  const x = {};
  const r = find(G.runes, b.rune); if (r) parseBonus(r.b.join('\n'), x);
  for (const id of b.sigils[set] || b.sigils[0] || []) { const s = find(G.sigils, id); if (s && !/swapping|disabling|cooldown|kill/i.test(s.d)) parseBonus(s.d.replace(/Increase Inflicted (\w+) Duration: (\d+)%/i, (_, c, n) => `Inflicted ${c.replace('Cripple', 'Crippled').replace('Chill', 'Chilled')} Duration: ${n}%`).replace(/Increase the duration of inflicted torment by 20%/, 'Inflicted Torment Duration: 20%'), x); }
  for (const [k, n] of Object.entries(b.infusions || {})) x[k] = (x[k] || 0) + 5 * n;
  const cons = [find(G.food, b.food)?.d, find(G.util, b.util)?.d].filter(Boolean); for (const c of cons) parseBonus(c, x);
  for (const k of A) o[k] += x[k] || 0;
  o.crit = x.crit || 0; o.condDur = x.condDur || 0; o.boonDur = x.boonDur || 0; o.dur = {}; o.conv = x.conv || []; o.hpPct = x.hpPct || 0;
  for (const [k, v] of Object.entries(x)) if (k.startsWith('dur_')) { let n = k.slice(4); n = { Chill: 'Chilled', Cripple: 'Crippled' }[n] || n; o.dur[n] = (o.dur[n] || 0) + v; }
  return o;
}
export const defense = p => DEFENSE[WEIGHT[p]];
export const baseHealth = p => BASE_HP[p];
export const critChance = (pre, add) => Math.min(1, Math.max(0, (pre - 895) / 2100 + add));
