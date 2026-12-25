import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDb, loadBench } from '../tools/lib.mjs';
import { fromBench } from '../js/core/build.js';
import { parseBonus, critChance } from '../js/core/stats.js';
import { makePlan, valueActs, play, metrics, Annealer, pack, unpack } from '../js/core/optimize.js';
import { gearSearch } from '../js/core/gearopt.js';
import { reportUrl, compareCasts, idle } from '../js/core/logs.js';
import { mergeSkill, diffFacts } from '../js/ui/live.js';

const db = loadDb(), recs = loadBench().filter(r => r.log_), get = q => recs.find(r => r.slug.includes(q));
const plan = (rec, o = {}) => { const P = makePlan(fromBench(rec, db.gear), db, { rec, ...o }); valueActs(P); return P; };

test('temporary food bonuses are not permanent stats', () => {
  assert.deepEqual(parseBonus('+200 Power for 30 Seconds on Kill\n+70 Ferocity', {}), { fer: 70 });
  assert.deepEqual(parseBonus('+100 Power\n+70 Ferocity', {}), { pow: 100, fer: 70 });
  assert.equal(parseBonus('+200 Power while Health Is Below 50%', {}).pow, undefined);
});
test('critical chance formula', () => { assert.ok(Math.abs(critChance(1000, 0) - 0.05) < 1e-9); assert.equal(critChance(4000, 0), 1); });

test('every benchmark rotation is legal and reproduces its log', () => {
  const err = [];
  for (const r of recs) { const P = plan(r), Z = play(P, P.seq0, {}); assert.ok(Z.dropped <= P.seq0.length * 0.01, `${r.slug} dropped ${Z.dropped}`); err.push(Math.abs(metrics(P, Z).dps / r.log_.dps - 1)); }
  err.sort((a, b) => a - b); const q = p => err[Math.floor(err.length * p)];
  assert.ok(q(.5) < 0.02, `median ${q(.5)}`); assert.ok(q(.95) < 0.08, `p95 ${q(.95)}`); assert.ok(err.at(-1) < 0.12, `worst ${err.at(-1)}`);
});
test('optimizer improves without breaking the rules it was given', () => {
  for (const q of ['power-reaper-greatsword-spear', 'power-weaver-spear', 'condition-thief-axe-dagger']) {
    const P = plan(get(q)), A = new Annealer(P, P.seq0, { dps: 1 }, { seed: 3 }); for (let i = 0; i < 10; i++) A.step(80, i / 10);
    const Z = play(P, A.best, { fill: false }), a = metrics(P, play(P, P.seq0, {})).dps, b = metrics(P, Z).dps;
    assert.equal(Z.dropped, 0, q); assert.ok(b >= a * 0.999, `${q} got worse`); assert.ok(b < a * 1.2, `${q} gained ${b / a}: a rule is missing`);
  }
});
test('prepared skills need preparing again', () => {
  const P = plan(get('condition-thief-axe-dagger')), use = P.acts.findIndex(a => a.n === 'Thousand Needles'); assert.ok(P.acts[use].need >= 0);
  const it = [use, 0, 0, 1, -1], Z = play(P, Array(12).fill(it), { fill: false }); assert.ok(Z.cnt[use] <= 2);
});
test('only Weaver gets dual attacks', () => { for (const r of recs.filter(r => r.prof === 'elementalist' || r.slug.startsWith('elementalist'))) { const P = makePlan(fromBench(r, db.gear), db, { rec: r }); if (P.M.elite !== 'Weaver') assert.ok(!P.acts.some(a => a.src === 'db' && a.A.sk?.a2), r.slug); } });
test('a plan can be packed, sent and unpacked', () => { const P = plan(get('power-weaver-spear')); assert.deepEqual(unpack(P, pack(P, P.seq0)), P.seq0.map(x => x.slice(0, 5))); });
test('fight length and boons change the result the right way', () => {
  const r = get('power-reaper-greatsword-spear'), P = plan(r, { horizon: 20 }), Z = play(P, P.seq0, {}); assert.ok(Math.abs(metrics(P, Z).time - 20) < 0.01);
  const full = metrics(plan(r), play(plan(r), plan(r).seq0, {})).dps, Q = plan(r, { env: { might: 0 } }); assert.ok(metrics(Q, play(Q, Q.seq0, {})).dps < full * 0.95);
});
test('gear search never returns something worse and stays plausible', () => {
  const r = get('power-scrapper-hammer'), b = fromBench(r, db.gear), P = plan(r), g = gearSearch(b, db, { rec: r, env: {}, seq: pack(P, P.seq0), weights: { dps: 1 } }); let s = g.next(); while (!s.done) s = g.next();
  assert.ok(s.value.gain >= 0 && s.value.gain < 0.1, `gain ${s.value.gain}`); assert.ok(!s.value.log.some(l => /on Kill/i.test(db.gear.food.find(f => f.n === l[0])?.d || '')));
});
test('balance updates rescale measured strength', () => {
  const old = { id: 1, n: 'X', f: [['D', 1, 1, 'Damage'], ['R', 10]], rd: 10, tm: { m: 400 } }, now = { id: 1, n: 'X', f: [['D', 1, 1.5, 'Damage'], ['R', 8]] }, m = mergeSkill(old, now);
  assert.equal(m.kx, 1.5); assert.equal(m.rd, undefined); assert.equal(m.tm.m, 400); assert.equal(diffFacts(old, now).now.length, 2); assert.equal(mergeSkill(old, { ...old, tm: undefined }).kx, undefined);
});
test('log helpers', () => {
  assert.equal(reportUrl('see https://dps.report/AbCd-20260101-120000_golem ok'), 'https://dps.report/getJson?permalink=AbCd-20260101-120000_golem'); assert.equal(reportUrl('https://example.com/x'), null);
  assert.equal(idle([[0, 1, 500], [1000, 2, 1000]], 2000), 0.25); assert.equal(compareCasts([[0, 1, 5]], [[0, 1, 5], [9, 1, 5]], 100, 100, String)[0].d, -1);
});
test('shipped data is complete', () => { const s = JSON.parse(readFileSync('data/skills.json')); assert.ok(s.length > 2300); assert.equal(new Set(s.map(x => x.id)).size, s.length); assert.ok(s.filter(x => x.tm).length > 700); });
