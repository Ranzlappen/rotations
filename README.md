# GW2 rotation lab

Simulate, optimize and practise Guild Wars 2 skill rotations in the browser. It is a static site: no build step, no server, works on a phone.

- **Rotation**: cast timeline you can edit by tapping, damage breakdown, and a multi-threaded search for DPS, burst window, condition damage, breakbar, healing, barrier, cleanses or boon output, in any mix.
- **Build**: profession, specializations, traits, skills, weapons, sigils, rune, relic, stats per piece, infusions, food, utility, squad boons and target. A gear search tests all of these against your rotation.
- **Practice**: a note track for your own keys, with timing grades and a floating window for use beside the game.
- **Logs**: load a dps.report link or an Elite Insights JSON file, compare it with the plan, and optimize from your own cast times.
- **Skills**: a sortable table of every skill with cast time, aftercast, recharge, charges, coefficients, hits, resource cost, upkeep, breakbar and conditions.

## Put it online

In the repository settings open **Pages** and set the source to **GitHub Actions**. Every push to `main` then tests and publishes the site.

## How it stays current

On every load the page compares its data with the official API. If the game build is newer, it downloads all skills and traits, applies the new numbers and lists what changed. The *Refresh data* workflow updates the slower sources (wiki, benchmark builds, logs) once a week.

## Accuracy

`npm run learn` replays each public benchmark log and writes `data/validation.json`, which the Accuracy tab shows.

| Check (168 logs) | Median error | 80th percentile | Worst |
|---|---|---|---|
| Build calibrated on its own log | 1.5% | 3.2% | 9.0% |
| Build predicted only from other builds | 6.6% | 14.9% | 44.7% |

Known limits:

- Critical hits count at their average, so results are expected DPS.
- Pets, some procs and food damage are taken from the log as a steady amount.
- Runes and relics without a modelled effect count for their stats only; the lists mark them.
- Revenant legends cannot be changed in the editor.
- A specialization without a benchmark log starts from an empty plan, and results there are rough.
- The search gains 2 to 3% over most benchmark rotations. Treat gains above 8% as a sign of a missing rule until a golem test confirms them.

It never sends key presses to the game. ArenaNet allows one action per key press.

## Code

| Path | Role |
|---|---|
| `js/core/sim.js`, `compile.js` | event simulator, and build to simulator model |
| `js/core/mods.js` | trait, rune, sigil and relic effects |
| `js/core/rules.js`, `optimize.js` | what may be cast when, calibration, search |
| `js/core/gearopt.js` | gear search |
| `js/core/logs.js` | Elite Insights JSON to the compact log format |
| `js/ui/` | the page |
| `tools/` | data pipeline |

With Node 22: `npm test`, and `npm run update` to rebuild all data from its sources.

Data: official Guild Wars 2 API, [Guild Wars 2 Wiki](https://wiki.guildwars2.com), [Snow Crows](https://snowcrows.com/benchmarks) benchmark logs on dps.report. Unofficial fan project; Guild Wars 2 belongs to ArenaNet.
