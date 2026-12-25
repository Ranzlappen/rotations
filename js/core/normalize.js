// Turns raw GW2 API v2 objects into the compact records the app uses.
// Shared by the Node data pipeline and by the in-browser live refresh,
// so a balance patch is normalised in exactly the same way in both places.

export const strip = s => (s || '').replace(/<[^>]+>/g, '');
const icon = u => (u || '').replace('https://render.guildwars2.com/file/', '').replace(/\.png$/, '');
export const iconUrl = k => k ? `https://render.guildwars2.com/file/${k}.png` : '';

const COND = { Poisoned: 'Poison', Poison: 'Poison', Blinded: 'Blind', Blind: 'Blind', Immobile: 'Immobile', Immobilized: 'Immobile', Chilled: 'Chilled', Crippled: 'Crippled' };
export const statusName = s => COND[s] || s;

// Compact fact encodings:
//  ['D', hits, coef, label]            strike damage
//  ['B', status, seconds, stacks]      boon / condition / effect
//  ['T', label, seconds]  ['N', label, value]  ['P', label, percent]
//  ['A', attribute, value, hits, label]   attribute adjust (healing, barrier, stats)
//  ['C', source, target, percent]      attribute conversion
//  ['CF', finisher, percent]  ['F', field]  ['R', seconds]  ['X', label]
function fact(f) {
  if (!f) return null;
  const t = strip(f.text);
  switch (f.type) {
    case 'Damage': return ['D', f.hit_count ?? 1, f.dmg_multiplier ?? 0, t];
    case 'Buff': return ['B', statusName(f.status), f.duration ?? 0, f.apply_count ?? 1];
    case 'PrefixedBuff': return ['B', statusName(f.status), f.duration ?? 0, f.apply_count ?? 1, f.prefix?.status || ''];
    case 'Time': case 'Duration': return ['T', t, f.duration ?? 0];
    case 'Number': return ['N', t, f.value ?? 0];
    case 'Percent': return ['P', t, f.percent ?? 0];
    case 'AttributeAdjust': case 'HealingAdjust': return ['A', f.target || 'Healing', f.value ?? 0, f.hit_count ?? 1, t];
    case 'BuffConversion': return ['C', f.source, f.target, f.percent ?? 0];
    case 'ComboFinisher': return ['CF', f.finisher_type, f.percent ?? 100];
    case 'ComboField': return ['F', f.field_type];
    case 'Recharge': return ['R', f.value ?? 0];
    case 'Range': return ['N', 'Range', f.value ?? 0];
    case 'NoData': return ['X', t];
    case 'StunBreak': return ['X', 'Breaks Stun'];
    case 'Unblockable': return ['X', 'Unblockable'];
    default: return null;
  }
}
// Keep array positions stable: traited facts refer to them by index.
const facts = a => (a || []).map(f => fact(f) || 0);
const traited = a => (a || []).map(f => { const x = fact(f); return x ? [f.requires_trait, f.overrides ?? -1, x] : null; }).filter(Boolean);

const put = (o, k, v) => { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) o[k] = v; };

export function normSkill(s) {
  const o = { id: s.id, n: s.name };
  put(o, 'd', strip(s.description));
  put(o, 'ic', icon(s.icon));
  put(o, 'ty', s.type); put(o, 'sl', s.slot);
  put(o, 'wt', s.weapon_type === 'None' ? '' : s.weapon_type);
  put(o, 'pr', s.professions?.length === 1 ? s.professions[0] : s.professions?.length ? '*' : '');
  put(o, 'sp', s.specialization);
  put(o, 'at', s.attunement); put(o, 'a2', s.dual_attunement); put(o, 'dw', s.dual_wield);
  put(o, 'cost', s.cost); put(o, 'ini', s.initiative);
  put(o, 'flip', s.flip_skill); put(o, 'next', s.next_chain); put(o, 'prev', s.prev_chain);
  put(o, 'tb', s.toolbelt_skill);
  put(o, 'bun', s.bundle_skills); put(o, 'tra', s.transform_skills); put(o, 'sub', s.subskills?.map(x => x.id));
  put(o, 'cat', s.categories);
  if (s.flags?.includes('NoUnderwater')) o.land = 1;
  put(o, 'f', facts(s.facts)); put(o, 'tf', traited(s.traited_facts));
  return o;
}
export function normTrait(t) {
  const o = { id: t.id, n: t.name, sp: t.specialization, tier: t.tier, ord: t.order, minor: t.slot === 'Minor' ? 1 : 0 };
  put(o, 'd', strip(t.description)); put(o, 'ic', icon(t.icon));
  put(o, 'f', facts(t.facts)); put(o, 'tf', traited(t.traited_facts));
  put(o, 'sk', t.skills?.map(x => x.id));
  return o;
}
export const normSpec = s => ({ id: s.id, n: s.name, pr: s.profession, el: s.elite ? 1 : 0, min: s.minor_traits, maj: s.major_traits, ic: icon(s.icon), bg: icon(s.background), wt: s.weapon_trait });
export function normProf(p) {
  const w = {};
  for (const [k, v] of Object.entries(p.weapons)) {
    w[k] = { fl: v.flags, sp: v.specialization, sk: v.skills.map(x => [x.id, x.slot, x.attunement || '', x.offhand || '', x.source || '']) };
  }
  return { id: p.id, n: p.name, code: p.code, ic: icon(p.icon_big || p.icon), specs: p.specializations, w, sk: p.skills.map(x => [x.id, x.slot, x.type, x.attunement || '', x.source || '']) };
}

export const usableSkill = s => !!(s.professions?.length || s.categories?.length);
