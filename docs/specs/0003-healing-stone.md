# SPEC-0003: Healing stone (revive item)

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | (none yet) |
| Created | 2026-12-11 |
| GDD sections | §3.3 "Downed State & Physical Squad Recovery" |
| Tracking | (none yet) |

## 1. Problem

Any standing raider can revive a stranger today, with no cost and no item ([SPEC-0001 §3.2](0001-downed-and-revive-feel.md)). A squadmate revive and a stranger revive take the same 5 s. The game has no item that changes a revive.

Pablo, 2026-12-11: *"Stranger revive should only be enabled if you have a specific item."* He named the item the **healing stone**. He also wants a squadmate revive to be faster with it than the normal revive.

## 2. References

The revive item is a design choice of this game. No reference is needed for the item itself. The stranger gate is a common idea: a rare or costly item gates a riskier action.

- **Arc Raiders** (from SPEC-0001): stranger revives are open to everyone. This spec does not copy that rule. It gates strangers behind an item.
- **Apex Legends**: a revive is faster with a better item. This spec takes the idea of a faster squad revive.

## 3. Player-facing behaviour

- **Who can revive, and when:**
  - A squadmate: any standing squadmate within `down.revive_reach_m`. No item is needed.
  - A stranger: a standing player within `down.revive_reach_m` who is **not** on the downed player's team. The reviver must **carry** a healing stone. Carrying means the stone is in the reviver's inventory (bag or belt). Being nearby, or having the stone on a teammate, does not count.
- **Channel length:**

| Reviver | Target | Channel |
|---|---|---|
| No stone | Squadmate | 5 s (300 ticks), as today |
| Carries a healing stone | Squadmate | **3 s (180 ticks)** |
| Carries a healing stone | Stranger | 5 s (300 ticks) |
| No stone | Stranger | Refused. No channel starts. |

- **Consumption:** A healing stone is used up when a revive with it completes. An interrupted channel does not use it up. The reviver keeps the stone.
- **Source:** A healing stone is a random drop. It is an entry in a loot table in `poses/items.json` (`tables`). Players find it in the raid like other loot. It is not sold, crafted, or granted by a quest in this spec.
- **Prompt:** A squadmate prompt is unchanged. A stranger prompt is shown only when the reviver carries a stone. It reads `[Hold F] Revive {name} (stranger)`. When the reviver has no stone, the prompt for a stranger is not shown.
- **What ends it:** The same interrupts as SPEC-0001 §3.2: a hit on the reviver, a move input, a command on the channel-interrupt list, leaving reach, or the target leaving the downed state. An interrupt does not use the stone.
- **What other players see:** Allies and enemies see the same kneel and ring as SPEC-0001. A stone revive uses a different ring colour and a stone sound, so a 3 s squadmate revive and a 5 s stranger revive can be told apart.

## 4. Rules & tunables (sim)

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Normal revive channel | `poses/balance.json` · `raid.down.revive_ticks` | 300 (5 s) | 1–864000 | Existing key. Used for a squadmate with no stone, and for a stranger with a stone. |
| Stone revive channel, squadmate | `poses/items.json` · `healing_stone.stats.revive_ticks_squadmate` (new) | 180 (3 s) | 1–`revive_ticks` | Must be shorter than the normal channel. Spawn refuses a stone that differs from this value. |
| Item that gates strangers | `poses/raid.json` · `down.stranger_revive_item` (new) | `"healing_stone"` | an item id from `poses/items.json` | `null` turns the gate off, which restores SPEC-0001 behaviour. |
| Stone use | `poses/items.json` · `healing_stone.consume_on_revive` (new) | `true` | `true` | Used up on a completed revive. See §8, Q1. |
| Stone drop | `poses/items.json` · `tables.<loot table>` entry `healing_stone` (new) | weight to set in the code PR | a positive integer weight | A random drop. Which loot table gets the entry, and its weight, is set in the code PR and reviewed by Pablo. |

Rules the sim enforces:

1. On a `revive` raid action, the sim checks the target. If the target is a stranger, the sim checks that the reviver carries `down.stranger_revive_item`. If the reviver does not carry it, the sim refuses the action and emits no channel.
2. The sim picks the channel length on the start tick: `revive_ticks_squadmate` when the target is a squadmate and the reviver carries a stone, `revive_ticks` otherwise.
3. The sim emits the channel length in `EV_REVIVE` (new field, `detail` or a second value). The client needs it to fill the ring. The client must not assume 300 ticks.
4. On a completed revive with a stone, the sim removes one stone from the reviver's inventory, once, on the completion tick. An interrupted channel removes nothing.

Events: `EV_REVIVE` carries the channel length (new). `EV_REVIVE_END` is unchanged; it reports `detail` as before.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start, squadmate with stone | `Revive_Kneel_In` / `Down_Being_Revived` (as SPEC-0001) | Stone chime, short (self); kneel cloth (others, 18 m) | Ring appears in stone colour (gold-blue) | `REVIVING {name}… 0% (HOLD F)`, 3 s | none |
| Start, stranger with stone | as above | Stone chime, low (self); kneel cloth and a low stone hum (others, 18 m, enemies too) | Ring appears in stone colour, dim | `REVIVING {name} (stranger)…`, 5 s | none |
| Loop / channel | `Revive_Loop` | Stone hum loop (self, others) | Ring fills, soft motes | Percent fill | none |
| Success | `Get_Up` / `Revive_Kneel_Out` | Gasp and chime, as SPEC-0001; stone shatter sound (self) | Heal flash | "+25% HP", stone used toast | Self: colour returns over 0.5 s |
| Interrupted | `Revive_Kneel_Out` (fast) | Cut sting, as SPEC-0001 | Ring shatters red | Banner with the cause; the stone is kept | none |
| Refused (stranger, no stone) | none | Soft denial click (self) | none | A toast: "A healing stone is needed to revive a stranger" | none |

Asset gaps (must exist before the ACs pass):
- A stone chime and stone hum: **new sounds**, or existing sounds reused and named in `sfxManifest.ts`.
- A "stone shatter" sound: new or reused.
- A ring colour for the stone: a data value, not an asset.

## 6. Acceptance criteria

1. **AC-1 (squadmate, no stone):** Given a downed squadmate within reach, and a reviver with no stone, when the reviver holds F, then the channel is 300 ticks → `combat_core/tests/downed_test.cpp`
2. **AC-2 (squadmate, stone):** Given a downed squadmate within reach, and a reviver who carries a stone, when the reviver holds F, then the channel is 180 ticks and completes at tick 180 → `combat_core/tests/downed_test.cpp`
3. **AC-3 (stranger, no stone):** Given a downed stranger within reach, and a reviver who carries no stone, when the reviver presses F, then no channel starts and no `revive` is accepted → `combat_core/tests/downed_test.cpp`
4. **AC-4 (stranger, stone):** Given a downed stranger within reach, and a reviver who carries a stone, when the reviver holds F, then the channel is 300 ticks and completes at tick 300 → `combat_core/tests/downed_test.cpp`
5. **AC-5 (consumption):** Given a completed revive with a stone, then exactly one stone is removed. Given an interrupted revive with a stone, then no stone is removed → `combat_core/tests/downed_test.cpp`
6. **AC-6 (carry rule):** Given a stone in a teammate's inventory and none in the reviver's, when the reviver presses F on a stranger, then the revive is refused → `combat_core/tests/downed_test.cpp`
7. **AC-7 (ring fill):** Given `EV_REVIVE` with a channel of 180 ticks, when 90 ticks have run, then the ring fill is 50% → `web/tests/downedPresentation.spec.ts`
8. **AC-8 (feel, presentation):** Given a stone revive, the trace shows the stone start sound and the stone-coloured ring → `web/tests/feel/client_trace.feel.ts`
9. **AC-9 (multiplayer):** Given three clients, when client A revives client B with a stone, every client shows the 180-tick ring → `web/tests/feel/multiplayer.feel.ts`
10. **AC-10 (playtest):** A tester can tell a 3 s stone revive from a 5 s normal revive by the ring and the sound, with the eyes closed.

## 7. Test plan

- **Impact areas** (`make test-plan`): `combat_core` (downed, items), `poses/` (`items.json`, `raid.json`, `balance.json`), `web/src/feedback/` (ring, HUD), `web/src/trace/`.
- **Sim tests:** `combat_core/tests/downed_test.cpp`, new cases for AC-1 to AC-6.
- **Client tests:** `web/tests/downedPresentation.spec.ts` (AC-7); `web/tests/feel/client_trace.feel.ts` (AC-8); `web/tests/feel/multiplayer.feel.ts` (AC-9, run with `npm run test:feel:mp`).
- **Manual playtest (3 to 5 steps):**
  1. Start a raid with two squadmates. Down one of them.
  2. Revive the squadmate with no stone. Time the channel. It must take about 5 s.
  3. Give the reviver a healing stone. Down the squadmate again. Revive. It must take about 3 s, and the stone must be used up.
  4. Down a stranger with no stone in the reviver's bag. The stranger prompt must not appear.
  5. Give the reviver a stone. Revive the stranger. It must take about 5 s.

How each kind of AC is tested is in [`docs/testing/feel-harness.md`](../testing/feel-harness.md).

## 8. Out of scope / decisions

Decided (2026-12-11). Q4 is Pablo's answer. Q1, Q2, Q3 and Q5 are the proposed defaults, and Pablo can change them:

- **Q1 — Use:** The healing stone is used up on each completed revive. It is not reusable. (`consume_on_revive: true`.) Default, to confirm.
- **Q2 — "Enemy":** "Enemy" means a stranger: any player not on the downed player's team. Default, to confirm.
- **Q3 — HP:** A stone revive restores the same 25% HP as a normal revive. Default, to confirm.
- **Q4 — Source:** The healing stone is a random drop from a loot table in `poses/items.json`. (Pablo, 2026-12-11.)
- **Q5 — Carry:** "Carries" means the stone is in the bag or the belt. A worn slot does not count. Default, to confirm.

Out of scope: a self-revive item, and the crawl time scale (SPEC-0001 AC-3). A value not yet set: the drop weight and which loot table gets the entry (see §4).

## 9. Changelog

- 2026-12-11 — Draft. Decisions from Pablo: the item is called the healing stone; a stranger revive needs one carried; a squadmate revive takes 3 s with one; a stranger revive takes 5 s.
- 2026-12-11 — Decisions recorded for Q1 to Q5 (§8). Q4: the stone is a random loot-table drop. Q1, Q2, Q3 and Q5 are the proposed defaults, to confirm.
