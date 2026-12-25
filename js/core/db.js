// Database container shared by Node tools, workers and the UI.
export function makeDb(raw) {
  const db = { gear: raw.gear, meta: raw.meta, profs: raw.profs, legends: raw.legends, bench: raw.bench, rules: raw.rules || {}, learned: raw.learned || { skills: {}, procs: {} } };
  db.skills = new Map(raw.skills.map(s => [s.id, s])); db.traits = new Map(raw.traits.map(t => [t.id, t])); db.specs = new Map(raw.specs.map(s => [s.id, s]));
  return db;
}
export const DATA_FILES = ['gear', 'meta', 'profs', 'legends', 'bench', 'skills', 'traits', 'specs', 'learned', 'rules'];
