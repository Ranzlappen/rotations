#!/usr/bin/env node
// Downloads raw source data into .cache/ (or $RAW). Everything here is public.
//   node tools/fetch.mjs            fetch what is missing
//   node tools/fetch.mjs --fresh    refetch the API, wiki lists and benchmark index
//
// Etiquette: identifies itself, low concurrency, and for the wiki reads only
// ordinary /wiki/ article pages (its robots.txt asks bots to stay off api.php).
import fs from 'node:fs';
import path from 'node:path';
const RAW = process.env.RAW || '.cache';
const FRESH = process.argv.includes('--fresh');
const UA = { 'User-Agent': 'gw2-rotation-lab/0.1 (skill database builder)' };
const API = 'https://api.guildwars2.com/v2';
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (const d of ['', 'logs', 'builds', 'wl']) fs.mkdirSync(path.join(RAW, d), { recursive: true });
const has = f => !FRESH && fs.existsSync(path.join(RAW, f));
const save = (f, t) => fs.writeFileSync(path.join(RAW, f), t);
async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.ok || r.status === 206) return await r.text();
      if (r.status === 404 || i >= 4) throw new Error(`${r.status} ${url}`);
    } catch (e) { if (i >= 4 || /^404/.test(e.message)) throw e; }
    await sleep(2500 * (i + 1));
  }
}
async function pool(jobs, n) { let k = 0; await Promise.all(Array.from({ length: n }, async () => { while (k < jobs.length) await jobs[k++](); })); }

for (const e of ['traits', 'specializations', 'professions', 'itemstats', 'legends', 'pets'])
  if (!has(e + '.json')) save(e + '.json', await get(`${API}/${e}?ids=all&v=latest`));
save('build.json', await get(`${API}/build`));
for (const e of ['skills', 'items']) {
  if (has(e + '.json')) continue;
  const ids = JSON.parse(await get(`${API}/${e}?v=latest`)), out = [], jobs = [];
  for (let i = 0; i < ids.length; i += 200) jobs.push(async () => out.push(...JSON.parse(await get(`${API}/${e}?ids=${ids.slice(i, i + 200)}&v=latest`))));
  await pool(jobs, 4);
  save(e + '.json', JSON.stringify(out.sort((a, b) => a.id - b.id)));
  console.log(e, out.length);
}
for (const p of ['guardian', 'warrior', 'engineer', 'ranger', 'thief', 'elementalist', 'mesmer', 'necromancer', 'revenant'])
  if (!has(`wl/${p}.html`)) { save(`wl/${p}.html`, await get(`https://wiki.guildwars2.com/wiki/List_of_${p}_skills`)); await sleep(500); }

// Wiki article of every listed skill: the only source that separates PvE from WvW/PvP numbers
// and lists the hits and conditions the API omits. Only the infobox part of a page is kept.
// Pages are fetched once; `--wiki` refetches those whose API record changed since.
{
  fs.mkdirSync(path.join(RAW, 'wp'), { recursive: true });
  const dec = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'"), pages = new Map();
  for (const f of fs.readdirSync(path.join(RAW, 'wl'))) for (const m of fs.readFileSync(path.join(RAW, 'wl', f), 'utf8').matchAll(/<a href="(\/wiki\/[^"#:?]+)" title="([^"]+)">/g)) pages.set(dec(m[2]), m[1]);
  const names = new Set(JSON.parse(fs.readFileSync(path.join(RAW, 'skills.json'))).filter(s => s.professions?.length && s.name).map(s => s.name));
  const file = u => 'wp/' + encodeURIComponent(decodeURIComponent(u.slice(6))).replace(/%/g, '_').slice(0, 180) + '.html';
  const index = {}, known = fs.existsSync('data/wiki.json') ? JSON.parse(fs.readFileSync('data/wiki.json')) : {}, todo = [];
  for (const [n, u] of pages) if (names.has(n.replace(/ \((?:.*)\)$/, '')) || names.has(n)) { index[n] = file(u); if (!fs.existsSync(path.join(RAW, file(u))) && !known[n]) todo.push([n, u]); }
  // the lists leave out most elite specialization skills: ask for those articles by name
  const have = new Set(Object.keys(index).map(n => n.replace(/ \((?:.*)\)$/, '')));
  for (const s of JSON.parse(fs.readFileSync(path.join(RAW, 'skills.json')))) if (s.professions?.length && s.name && s.slot && !have.has(s.name) && !/[<>#|\[\]{}]/.test(s.name)) { have.add(s.name); const u = '/wiki/' + encodeURIComponent(s.name.replace(/ /g, '_')); index[s.name] = file(u); if (!fs.existsSync(path.join(RAW, file(u))) && !known[s.name]) todo.push([s.name, u]); }
  save('wp.json', JSON.stringify(index));
  console.log('wiki pages', Object.keys(index).length, 'to fetch', todo.length);
  let k = 0; await pool(todo.map(([n, u]) => async () => {
    try { const h = await get('https://wiki.guildwars2.com' + u), a = h.indexOf('mw-parser-output'), b = h.indexOf('<h2', a + 10); save(file(u), h.slice(Math.max(0, a), b > a ? b : undefined)); } catch (e) { console.warn(n, e.message); }
    if (++k % 200 === 0) console.log(k); await sleep(250);
  }), 3);
}

// Snow Crows benchmark index -> build pages -> public dps.report logs.
if (!has('bench.html')) save('bench.html', await get('https://snowcrows.com/benchmarks'));
const cards = fs.readFileSync(path.join(RAW, 'bench.html'), 'utf8').split('hover:bg-black/30 gap-4 items-center').slice(1);
const un = s => s?.replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").trim();
const bench = [];
for (const c of cards) {
  const url = c.match(/href="(\/builds\/[^"]+)"/)?.[1]; if (!url) continue;
  const n = [...c.matchAll(/<\/i>\s*([\d,]{5,7})\s*</g)].map(m => +m[1].replace(/,/g, ''));
  bench.push({ url, slug: url.split('/').slice(3).join('__'), log: c.match(/https:\/\/(?:b\.)?dps\.report\/[^"]+/)?.[0] || null, max: n[0], avg: n[1],
    spec: un(c.match(/uppercase text-xs font-bold[^>]*>\s*([^<]+?)\s*</)?.[1]), name: un(c.match(/line-clamp-1">\s*([^<]+?)\s*</)?.[1]), sub: un(c.match(/<span class="mr-1">([^<]+)</)?.[1]) });
}
const old = fs.existsSync(path.join(RAW, 'bench.json')) ? JSON.parse(fs.readFileSync(path.join(RAW, 'bench.json'))) : [];
const oldLog = new Map(old.map(o => [o.url, o.log]));
save('bench.json', JSON.stringify(bench, null, 1));
const jobs = [];
for (const b of bench) {
  const changed = oldLog.has(b.url) && oldLog.get(b.url) !== b.log, lf = `logs/${b.slug}.json`, bf = `builds/${b.slug}.html`;
  const miss = f => changed || !fs.existsSync(path.join(RAW, f));
  if (miss(bf)) jobs.push(async () => { save(bf, await get('https://snowcrows.com' + b.url)); await sleep(300); });
  if (b.log && miss(lf)) jobs.push(async () => { save(lf, await get(b.log.replace(/(https:\/\/[a-z.]+)\/(.*)/, '$1/getJson?permalink=$2'))); await sleep(300); });
}
await pool(jobs, 3);
console.log('benchmarks', bench.length, 'downloaded', jobs.length);
