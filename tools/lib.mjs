import fs from 'node:fs';
import { makeDb, DATA_FILES } from '../js/core/db.js';
export const loadDb = () => makeDb(Object.fromEntries(DATA_FILES.map(f => [f, fs.existsSync(`data/${f}.json`) ? JSON.parse(fs.readFileSync(`data/${f}.json`, 'utf8')) : undefined])));
export const loadBench = () => fs.readdirSync('data/bench').sort().flatMap(f => Object.values(JSON.parse(fs.readFileSync('data/bench/' + f, 'utf8'))));
