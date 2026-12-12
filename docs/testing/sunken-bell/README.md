# Sunken Bell playtest record

This is an empty record for [#73](https://github.com/nycrew-studios/riftide/issues/73), [SPEC-0024 §7.3 and AC-19](https://github.com/nycrew-studios/riftide/blob/main/docs/specs/0024-sunken-bell-shared-objective.md).
The team merged the draft in [PR 85](https://github.com/nycrew-studios/riftide/pull/85). Hiran still owns D-10 for art and sound.
Wait for design acceptance and a playable build before collecting results.

## Route key

Use [Rupture Valley](../../../web/maps/rupture_valley.map.json), room 12, North Bell Chapel.
Use the North Bell Chapel Reliquary for the quiet run. The draft places the Bell at (0, −56) m.

| Direction | Map doorway | Adjacent room |
| --- | --- | --- |
| West | `N.chapel-wr_b` | 15, North Left Ruins · Inner |
| East | `N.chapel-er_b` | 17, North Right Ruins · Inner |
| North | `N.fore-chapel` | 11, North Chapel Forecourt |
| South | `N.chapel-cause` | 13, North Chapel Causeway |

## Runs

1. Give both squads equal gear. Record the build and raid seed.
2. Record each squad's intended route privately before the encounter. Use room numbers in travel order.
3. Capture each squad's full map before and after each toll. Use the raid clock for all times.
4. Record one [route row](routes.csv) per squad and toll. Use one row per squad for a quiet run.
5. Record one [piece row](pieces.csv) for each change of location or carrier. Use the simulation item UID.
6. Record each player's [private response](responses.csv) before the squad discusses the result. Use player codes.

| Run | Setup | Observation |
| --- | --- | --- |
| Quiet | A trio loots the reliquary without ringing. | Measure room time and record the exit route. |
| Defense | A trio rings without rivals nearby. | Record positions, meter time, piece allocation and retreat. |
| Contest | Start a second trio 60–90 m from the Bell. | Record its first turn toward the Bell and its doorway. Record success or failure for each attempt. |
| Capture | Leave north after the hoard opens. Let rivals pursue. | Record each down, transfer, drop and extraction. Check pursuit after tracking ends 60 s after opening. |
| Solo | One player rings and holds the circle. | Record whether the player completes 20 s and which piece the player takes. |

Use `NA` for an inapplicable field and `unknown` for missing evidence. Keep failed attempts.
Use `start`, `fail`, `done` or `quiet` for the toll column.
For the quiet run, use chapel entry as the comparison time. Exclude quiet runs from the toll response count.

## Review

- Compare the planned route with the recorded path. Record the first different doorway and the reason the player gave.
- Report changed routes per squad and run. Count each squad once even when the defense took two attempts.
- Separate a turn toward the sound from a planned chapel visit. Keep uncertain cases separate.
- Check each of the four pieces from the opened hoard. A UID can have only one final outcome.
- Compare each player's actual share with their answer about risk. Record participation credit separately from ownership.

Ask each player these questions from §7.3.

1. Did the Bell change your plan?
2. Was your share worth the risk?
3. What will you do next time?
