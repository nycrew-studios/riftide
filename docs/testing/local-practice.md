# Local practice squads

[Issue #66](https://github.com/nycrew-studios/riftide/issues/66) covers offline raids. Online queues use the server's squad rules.

In Dive, choose **Solos** or **Trios** on the Party step. Set the bot counts on the Map step.

- **Solos** gives each rival a separate team. The game ignores saved allies for this raid.
- **Trios** keeps up to two allies. If you choose one ally and seven rivals, the team sizes are 2, 3, 3 and 1.
- The game keeps your saved bot counts when you switch modes. It leaves unfilled seats empty.

## Repeat the roster checks

Use these query strings with the local game URL. Quick Dive uses the ally count plus the hero to determine team size.
This also permits custom practice with two or four players per team.

| Map | Query | Expected roster including the hero |
| --- | --- | --- |
| Citadel Grounds | `?map=citadel_grounds&quickdive=sword&allies=2&rivals=9` | 4 teams of 3 |
| Rupture Valley | `?map=rupture_valley&quickdive=sword&allies=2&rivals=12` | 5 teams of 3 |
| Obsidian Citadel | `?map=obsidian_citadel&quickdive=sword&allies=0&rivals=11` | 12 independent players |

Each rival team needs a landing on maps with dedicated squad landings. The Drowned Parish has four rival landings.
It supports four rival trios or four solo rivals. The game omits extra rivals on this map.

On maps with solo starts, the planner skips starts within 14 m of the hero. Other maps use squad starts and available room positions.
If the planner cannot place a bot safely, it leaves the seat empty.

The roster tests in [raidPacing.spec.ts](../../web/tests/raidPacing.spec.ts) use seed 1337.
They compare repeated plans, check clearance and verify team IDs in the simulation.
