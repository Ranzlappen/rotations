// Replays every benchmark log through the same path the app uses and stores the result next to the learned-model checks.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadDb, loadBench } from './lib.mjs';
import { fromBench } from '../js/core/build.js';
import { makePlan, valueActs, play, metrics } from '../js/core/optimize.js';
const db = loadDb(), f = new URL('../data/validation.json', import.meta.url), V = new Map(JSON.parse(readFileSync(f)).map(x => [x.slug, x])), err = [];
for (const rec of loadBench()) { const v = V.get(rec.slug); if (!rec.log_ || !v) continue; const P = makePlan(fromBench(rec, db.gear), db, { rec }); valueActs(P); v.cal = Math.round(metrics(P, play(P, P.seq0, {}), 10).dps); err.push(Math.abs(v.cal / v.real - 1)); }
writeFileSync(f, JSON.stringify([...V.values()])); err.sort((a, b) => a - b); const q = p => (err[Math.floor(err.length * p)] * 100).toFixed(1) + '%';
console.log(`${err.length} logs replayed: median error ${q(.5)}, p80 ${q(.8)}, p95 ${q(.95)}, worst ${(err.at(-1) * 100).toFixed(1)}%`);
