# Rescue experiments (proposed, not agreed)

| Field | Value |
|---|---|
| Status | Proposed. Nothing here is agreed behaviour. |
| Owner | Pablo |
| Created | 2026-12-11 |
| Tracking | [#71](https://github.com/nycrew-studios/riftide/issues/71). Related: #70 ([SPEC-0022](../specs/0022-class-cooperation-openings.md)), #72 ([SPEC-0023](../specs/0023-practice-ally-bots.md)), #67 and #68 (presentation), #69 (help action and pings). |
| Agreed rules | [SPEC-0001](../specs/0001-downed-and-revive-feel.md) (downed, revive, finisher) and [SPEC-0003](../specs/0003-healing-stone.md) (healing stone). This file changes neither. |

This file holds measurements and rule experiments for rescues. It is separate from the specs on purpose. An experiment becomes a rule only after Pablo agrees and a spec records it.

Do not change damage from 1 bot fight. Keep deliberate counterplay: the finisher, focused attacks and the interrupts stay as they are in every experiment.

## 1. Baseline evidence (review `8d15f1b`, local bots)

From `evidence.csv` in the local review folder. 1 tick = 1/60 s. The downed pool is `down.hp` × `down.bleed_ticks` = 300 × 3600 points. A hit drains damage × 3600. The bleed drains 300 points per tick. So at the down tick the pool equals 300 HP of hits, and it loses 5 HP of that per second.

| Run | Down tick | Out tick | Down to death | Hits on the downed player | What emptied the pool |
|---|---|---|---|---|---|
| Parish, `trio` | 418 | 484 | 66 ticks (1.10 s) | 2 (30, then 316) | 1 hit of 316 points |
| Parish, `hold` | 256 | 344 | 88 ticks (1.47 s) | 8 (45, 44, 26, 50, 28, 44, 44, 141) | 7 hits of 281 in total, then 1 hit of 141 |
| Rescue, `save` | 50 | (revived at 457) | (none) | 0 | Revive started at 158; done at 457 (300 ticks) |

Time to down from the review (1 run each, idle defender):

| Situation | First hit to down |
|---|---|
| 1 Swordmaster | 211 ticks (3.52 s) |
| 3 Swordmasters | 65 ticks (1.08 s) |
| Hero attacked first, targets changed | 528 ticks (8.80 s) |
| Hero stayed near Torin, Sera fought alone | 379 ticks (6.32 s) |

Limits of this evidence:

- The log does not say if a hit came from a hitbox, a projectile or an area burst (hazard). So the evidence cannot show that the 316-point hit was incidental area damage.
- Each row is 1 run with scripted bots. It cannot estimate a human fight.

## 2. E1: Measure the rescue window (no rule change)

**Question:** after the first sign of danger, does an ally have time to act before a squadmate dies?

**Measures, per downed player:**

| Measure | Definition |
|---|---|
| First visible danger | The first tick an attack that later hits the victim starts, and the attacker is in sight of the victim or of a squadmate (the team-sight query of SPEC-0022 §4). |
| First hit | The first `EV_HIT` on the victim in this engagement. |
| First available response | The first tick a squadmate could act: in reach for a revive (`down.revive_reach_m`), or in range and off cooldown for an interrupt (SPEC-0022), or with a smoke vial on the belt and in throw range. |
| Down | `EV_DOWN`. |
| Down to death | `EV_DOWN` to `EV_DOWN_OUT`, with the cause. |
| Hit source | For each hit on a downed player: hitbox, projectile or hazard, and the move id. **New trace field.** |

**Method:**

1. Add the hit source to the client trace (`web/src/trace/`). This is instrumentation only.
2. Run the 4 baseline situations of §1 as replays with fixed seeds: `replays/rescue_window_<case>.json`.
3. Run the human sessions of §5.

**Decision rule (proposed):** if the median time from first visible danger to down is shorter than 1 s with 3 attackers, change the warning (#68) or the time between hits first. Change downed damage only after E2.

## 3. E2: Limit incidental area damage just after a fall

**Question:** does a short limit on area damage after a fall give allies a chance to act, without making every rescue safe?

| Variant | Rule |
|---|---|
| Baseline (today) | Every player hit, hazard or projectile on a downed player drains the pool. |
| Fall grace | For `down.fall_grace_ticks` after `EV_DOWN`, a **hazard** burst (area damage) on a downed player drains only `down.fall_grace_area_permille` of its damage. Hitboxes, projectiles and the finisher drain in full. |

**Proposed tunables (only for the experiment):**

| Tunable | File · key | Experiment value | Bounds | Notes |
|---|---|---|---|---|
| Grace length | `poses/balance.json` · `raid.down.fall_grace_ticks` | 60 (1 s) | 0–120 | 0 = baseline. |
| Area share | `poses/balance.json` · `raid.down.fall_grace_area_permille` | 0 | 0–1000 | 1000 = baseline. |

**Open points before a trial:**

- "Incidental" is defined here as a hazard burst. A melee move with a 360° hitbox (for example `spinning_attack`) is also area damage, but it is a hitbox. Pablo decides if such moves count (a move flag in data), or if hazards are enough.
- A hazard that the attacker aims at the downed player is deliberate. The proposal does not tell the two apart. The grace is short, so this is accepted for the trial.

**Measures:** down to death, ally responses started inside the window, revives completed, finishers completed, and rescues that failed. Compare the baseline and the fall grace in separate sessions.

**Success (proposed):** more ally responses start before death, and the revive success rate does not rise above an agreed limit (Pablo, §6). The finisher success rate on an undefended downed player stays the same.

## 4. E3 and E4: Class cover and bot rescue

- **E3, a Mage covers a revive:** SPEC-0022 AC-9 and AC-10 are the scripted form. In human sessions, count revives that a Nova covered and the rival counters (wait, flank, bait).
- **E4, bot rescue:** SPEC-0023 AC-2 to AC-5 are the scripted form. In practice raids, count bot revives that completed, bot revives that a rival interrupted, and revives the bot did not start because of danger.

## 5. Human sessions (proposed)

Follow the review's pilot: 24 players in 8 trios, 2 lobbies of 4 trios, 4 raids each on the same map with equal gear. Then:

1. Run E1 in every raid. It changes nothing.
2. Run E2 in a separate session from portal tests. Alternate baseline and fall grace between lobbies. Keep the order reversed between lobbies.
3. Alternate voice availability.
4. Record both clients for each squad and keep a replay of each raid.
5. After each raid, ask each player privately which teammate changed the result.

## 6. Decisions for Pablo

- [x] Run E1 instrumentation first, before any rule trial. Pablo, 2026-12-12.
- [ ] Is a hazard burst the definition of "incidental area damage" for E2, or do 360° melee moves count too? Pablo, 2026-12-12: not decided; test it. Run E2 with both definitions in separate sessions.
- [ ] What revive success rate is too high for E2 (the "every rescue is safe" limit)? Pablo, 2026-12-12: not decided; set it from the E1 baseline and the first E2 sessions.
- [x] E2 sessions use no bots. Bot fights only check that the rule works, not its balance. Pablo, 2026-12-12.
