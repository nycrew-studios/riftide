# Spawn Pacing Standard (Riftide maps)

How long a raid stays PvE-only after spawning, how to measure it, and the targets every raid map should meet.
Run the audit with `cd web && npx tsx tools/audit_spawn_pacing.ts <map> [--enforce]`.

## 1. What the industry actually publishes

No extraction studio publishes numeric spawn-spacing or time-to-contact standards. What is public is the
design pattern and the failure players complain about:

| Game | Public facts | Lesson for Riftide |
|---|---|---|
| Escape from Tarkov | Up to ~14 PMCs per raid, 20–50 min raids, extracts sit opposite your spawn. Ground Zero shipped with spawns that put fights "steps away" from entry, and BSG has repeatedly patched spawns (e.g. Lighthouse). | Spawn-rush is the #1 spawn complaint; a raid's first ~30 s must be safe. Extracts away from spawns pull everyone through the middle. |
| Dark and Darker | 5×5 module grids, up to 18 players (20 High-Roller), trios. Spawns in outer modules; every module is gated by mobs and doors, so the *first* PvP fight usually waits until players have cleared their own modules. "Spawn rushing" is still a long-running community complaint. | Distance alone doesn't create pacing; **private PvE + loot right next to each spawn** does. |
| Arc Raiders | Trios/duos/solos, ~15–21 players on large semi-open maps; Embark describes approachability as a key pillar and closes extracts as the round goes on. | Newcomer-friendly maps give players time to orient before PvP; pressure is ramped later by the extract timer, not at spawn. |
| Hunt: Showdown (pattern reference) | 1 km² maps, 12 players, **all spawns on the map edge**, compounds roughly equidistant; spawns that are close together (e.g. near Davant Ranch) are called out by players. | Perimeter spawns + equidistant POIs = fair starts. Measure the worst pair, not the average. |

So we turn the shared pattern into numbers that fit **our** move speeds.

## 2. Why the metrics are in seconds, not metres

Riftide classes run at 6.3–6.8 m/s and the swordmaster sprints at **7.4 m/s with no stamina cost**
(`poses/actors.json`). A 220 m GDD-scale map is crossed in ~30 s, so map size alone cannot buy minutes the
way Tarkov's multi-km² maps do. Every target is therefore a time, measured on the real walk grid
(walls/pillars inflated by the largest pushbox, octile paths) at:

- **sprint** = fastest class's sprint (worst-case rusher);
- **run** = slowest class's run (paced roaming).

## 3. Metrics and targets

| Metric | Definition | Solo | Trio | Why |
|---|---|---|---|---|
| Spawn-rush | Shortest path to the nearest enemy spawn ÷ sprint | ≥ 20 s | ≥ 25 s | The Tarkov/DaD complaint: being shot before you've done anything. 20 s covers loading-in, gearing up, and the first PvE fight. Trios get more because a trio rush is three times as lethal. |
| Mutual-rush meet | Same path ÷ (2 × sprint): both players sprint straight at each other | ≥ 10 s | ≥ 12.5 s | The absolute worst case; it can never be shorter. |
| Paced first contact | Both clear their home pocket (`homeStopS`), then walk toward each other at run speed | ≥ 30 s | ≥ 30 s | Typical, non-rushing players get at least half a minute of PvE before their first PvP. |
| Home-loot window | Fastest enemy sprint to *your* home cache − (your walk to it + `homeStopS`) | ≥ 0 s | ≥ 0 s | The DaD guarantee: you can always finish your own module before a rusher reaches it. |
| Fairness spread | (max − min) / max of the spawn-rush time across all spawns | ≤ 15 % | ≤ 15 % | Hunt's equidistance: no spawn is a guaranteed early fight. |

`homeStopS` is the estimated time to clear a pocket's guard (one 500 HP grunt, ~8 s) and loot its cache
(~8 s), so 16 s. It's an estimate, so retune it from playtest telemetry.

### What was revised and why

The first draft targeted 40 s solo / 60 s trio paced contact and 30 s trio spawn-rush. At a 7.4 m/s
stamina-free sprint, those need ~300 m of private path per spawn pair. That means a map well past the GDD's
220 m scale (Rupture Reaches is already 276 m). The guaranteed **home-loot window** replaced the longer
paced targets: it protects the thing players actually care about (their first loot), whatever the map size.
To get back to minute-scale pacing, the strongest lever is **sprint stamina** (`sprint.stamina_per_s`,
currently 0), not a bigger map.

## 4. Current results

| Map | Solo rush | Trio rush | Paced contact (solo / trio) | Home-loot window | Spread |
|---|---|---|---|---|---|
| Rupture Valley | 5.7 s ✗ | 8.8 s ✗ | 3.3 s / 5.2 s ✗ | n/a | 11 % / 3 % |
| **Rupture Reaches** | **25.2 s ✓** | **28.7 s ✓** | **30.8 s / 32.9 s ✓** | **+2.0 s / +5.9 s ✓** | **1 % / 1 %** |
