# SPEC-0003: Healing stone (revive item)

| Field | Value |
|---|---|
| Status | Accepted |
| Owner | Pablo |
| Reviewers | (none yet) |
| Created | 2026-12-11 |
| GDD sections | §3.3 "Downed State & Physical Squad Recovery" |
| Tracking | [#71](https://github.com/nycrew-studios/riftide/issues/71). Presentation: #67 (sound) and #68 (visibility). Bots: [SPEC-0023](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/specs/0023-practice-ally-bots.md). Proposed rescue experiments: [rescue-experiments.md](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/testing/rescue-experiments.md). Epic #26. |

## 1. Problem

Any standing raider can revive a stranger today, with no cost and no item ([SPEC-0001 §3.2](0001-downed-and-revive-feel.md)). A squadmate revive and a stranger revive take the same 5 s. The game has no item that changes a revive.

Pablo, 2026-12-11: *"Stranger revive should only be enabled if you have a specific item."* He named the item the **healing stone**. He also wants a squadmate revive to be faster with it than the normal revive.

### 1.1 Audit of the current build (`8d15f1b`, 2026-12-11)

The GDD (§3.3, change entry `2026-12-11-healing-stone-gates-stranger-revives-speeds-squadmate-revive.md`) already states the stone rules. The code does not implement them yet. The client and the sim also disagree:

| Area | Current behaviour | Source |
|---|---|---|
| Sim, stranger revive | Accepted with no item. Channel 300 ticks. | [downed.cpp](../../combat_core/src/downed.cpp) `revive_actions` |
| Sim, revive length | 1 value for every revive: `down.revive_ticks` 300. | [balance.json](../../poses/balance.json) `raid.down.revive_ticks` |
| Sim, `EV_REVIVE` | Carries no channel length (value 0 in the review log). | `EV_REVIVE` in [events.h](../../combat_core/include/combat/events.h) |
| Client, stranger revive | Never sent. `STRANGER_REVIVE_ITEM` is `null`. | [downedTuning.ts](../../web/src/feedback/downedTuning.ts) |
| Client, F on a downed stranger | Sends `execute` (finisher), not `revive`. | `handleInteract` in [main.ts](../../web/src/main.ts) |
| Client, ring length | Always `down.revive_ticks`. | `reviveChannelTicks` in `downedTuning.ts` |
| Item | No `healing_stone` in [items.json](../../poses/items.json). | (none) |
| Belt | The belt is 4 worn slots, `utility_1` to `utility_4`. | [raid.json](../../poses/raid.json) `worn_slots` |
| Online | The host runs the same sim. A raw `revive` on a stranger from any client is accepted. The client gate is presentation only. | [raid_host.cpp](../../netcode/src/raid_host.cpp) |
| Tests | The `combat_core` GoogleTest suite (with `downed_test.cpp`) is not built by `make` or CI (`-DCOMBAT_TESTS=OFF`). Its script folder `game/tests/scripts/` does not exist. The downed rules that run in the gate are in `web/tests/feel/downed.spec.ts`. | [Makefile](../../Makefile), [ci.yml](../../.github/workflows/ci.yml) |

Review evidence (local, `Riftide-8d15f1b`):

- Rescue recording: the revive started at tick 158 and ended `done` at tick 457 (300 ticks). The target stood with 250 of 1,000 HP.
- 2 Parish fights: a downed player died 66 ticks (1.10 s) and 88 ticks (1.47 s) after going down. Both are shorter than the 90-tick execute and the 300-tick revive. The proposed measurement is in [rescue-experiments.md](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/testing/rescue-experiments.md), not in this spec.

## 2. References

The revive item is a design choice of this game. No reference is needed for the item itself. The stranger gate is a common idea: a rare or costly item gates a riskier action.

- **Arc Raiders** (from SPEC-0001): stranger revives are open to everyone. This spec does not copy that rule. It gates strangers behind an item.
- **Apex Legends**: a revive is faster with a better item. This spec takes the idea of a faster squad revive.
- **Arc Raiders** (defibrillator): a single-use item that a raider spends to get a downed raider up. This spec takes the single use: each completed stone revive uses 1 stone (Pablo, 2026-12-12).

## 3. Player-facing behaviour

### 3.1 Agreed rules (Pablo, 2026-12-11 and 2026-12-12; GDD §3.3)

- **Who can revive, and when:**
  - A squadmate: any standing squadmate within `down.revive_reach_m`. No item is needed.
  - A stranger: a standing player within `down.revive_reach_m` who is **not** on the downed player's team. The reviver must **carry** a healing stone.
- **Channel length:**

| Reviver | Target | Channel |
|---|---|---|
| No stone | Squadmate | 5 s (300 ticks), as today |
| Carries a healing stone | Squadmate | **3 s (180 ticks)** |
| Carries a healing stone | Stranger | 5 s (300 ticks) |
| No stone | Stranger | Refused. No channel starts. |

- **Consumption:** the stone is used up when a revive that used it completes, for a squadmate (3 s) and for a stranger (5 s). It is single-use, as the Arc Raiders defibrillator (Q1, Pablo, 2026-12-12).
- **Keys:** F on a downed stranger stays the finisher. A stranger revive uses **V**, held as F is held (Q6 and Q9, Pablo, 2026-12-12). A squadmate revive stays on F.
- **Source:** a healing stone is a random drop from a loot table in `poses/items.json` (Q4).

### 3.2 Agreed details (Pablo, 2026-12-12)

- **Stranger:** any player who is not on the downed player's team (Q2).
- **Carry:** the stone counts in the bag or in a belt slot (`utility_1` to `utility_4`). A gear slot (weapon, head, body, hands, feet) does not count (Q5). Being nearby, or a stone on a teammate, does not count.
- **HP:** a stone revive restores 25% HP, as a normal revive (Q3).
- **Interrupt:** an interrupted channel does not use the stone. The reviver keeps it.
- **Bots:** an ally bot uses a carried stone for a squadmate revive by the same rule as a person. No bot revives a stranger (Q8; [SPEC-0023](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/specs/0023-practice-ally-bots.md)).

### 3.3 Keys on a downed stranger (Q6 and Q9, decided)

- **F:** starts the finisher (`execute`), as today. F never starts a stranger revive.
- **V (hold):** starts a stranger revive (`revive`) when the reviver carries a stone. Release ends the channel (`revive_stop`), as F does for a squadmate revive.
- **No stone:** V shows no prompt and sends no action on a downed stranger.
- **Binding:** V in both control schemes (WASD and MOBA), as a new rebindable keybind `reviveStranger` in [settingsStore.ts](../../web/src/meta/settingsStore.ts). On touch, a separate "Revive" button appears in the action bar (SPEC-0017) only while the V prompt shows. Coordinate the bindings with #69, which adds a help action for a downed player.
- **Fog toggle removed:** V used to toggle the fog-of-war shroud in a raid. Players can no longer turn the shroud off: the V key, the HUD "Torch" button and the dead Settings row are gone (Q10). V on the hub Dive screen opens the Vault; that screen is not in a raid, so it does not conflict.
- **Sim:** no change for keys. The sim gets the same `revive` and `execute` actions as today.

### 3.4 Rules that already exist and stay the same

These rules are in the sim today. The stone does not change them. The ACs in §6 pin them with a stone.

- **Interrupts:** a hit on the reviver, a move input, a command on `channel_interrupts`, release of F (or of V for a stranger revive), leaving reach, the reviver going down or out, or the target gone (SPEC-0001 §3.2).
- **Competing revives:** a second reviver on the same target is refused `busy`. Only 1 stone can be used for 1 revive.
- **Revive against execute:** a finisher is refused `busy` while a revive runs on the target. A revive can start while a finisher runs. The first channel to complete decides. The other one ends `gone`.
- **Extraction while downed:** a downed player inside an open seam's `extract_radius_m` extracts. A revive on that player ends `gone`. No stone is used.

### 3.5 Prompts and what other players see

- **Prompt:** a squadmate prompt is unchanged. On a downed stranger, the F prompt is the finisher, as today. A second prompt appears only when the reviver carries a stone. It reads `[Hold V] Revive {name} (stranger)` (§3.3).
- **Ring:** the ring fills over the channel length that the sim sends. The client must not assume 300 ticks.
- **Others:** allies and enemies see the same kneel and ring as SPEC-0001. A stone revive uses a different ring colour, so a 3 s squadmate revive and a 5 s stranger revive can be told apart. Sound for the stone belongs to #67.

## 4. Rules & tunables (sim)

Local implementation notes for review on 2026-12-12

- The second `chest_rich` draw includes one stone among 6 equal choices. The stone has a value of 120 gold.
- The simulation refuses all item moves during a revive. It returns `busy` until completion or interruption.
- The start event sets `value2` to 1 for a stone and 0 otherwise. The snapshot keeps the selected duration.
- AC-4 uses V as specified by Q9. The earlier AC-4 text in PR #82 still named F.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Normal revive channel | `poses/balance.json` · `raid.down.revive_ticks` | 300 (5 s) | 1–864000 | Existing key. Used for a squadmate with no stone, and for a stranger with a stone. |
| Stone revive channel, squadmate | `poses/items.json` · `healing_stone.stats.revive_ticks_squadmate` (new) | 180 (3 s) | 1–`revive_ticks` | Must be shorter than the normal channel. Load refuses a value outside the bounds. |
| Item that gates strangers | `poses/raid.json` · `down.stranger_revive_item` (new) | `"healing_stone"` | an item id from `poses/items.json`, or `null` | `null` turns the gate off, which restores SPEC-0001 behaviour. |
| Stone use | `poses/items.json` · `healing_stone.consume_on_revive` (new) | `true` | `true` | Used up on every completed stone revive, squadmate or stranger (§8, Q1, decided). |
| Stone drop | `poses/items.json` · `tables.<loot table>` entry `healing_stone` (new) | weight to set in the code PR | a positive integer weight | Which table (`chest_common`, `chest_rich`, `chest_vault`, `reliquary`) and the weight are set in the code PR and reviewed by Pablo. |

Rules the sim enforces:

1. On a `revive` raid action, the sim checks the target. If the target is a stranger, the sim checks that the reviver carries `down.stranger_revive_item` (bag or `utility_1` to `utility_4`). If not, the sim refuses the action with a new refusal `REFUSE_NO_REVIVE_ITEM` and starts no channel.
2. The sim picks the channel length on the start tick: `revive_ticks_squadmate` when the target is a squadmate and the reviver carries a stone, `revive_ticks` otherwise. The length does not change during the channel, even if the stone leaves the inventory.
3. The sim emits the channel length in `EV_REVIVE` (`value`). The client fills the ring from it.
4. On a completed revive that used a stone, the sim removes 1 stone from the reviver's inventory, 1 time, on the completion tick. It takes the stone from the bag first, then from the lowest belt slot. An interrupted channel removes nothing.
5. Only the sim decides. The client shows the prompt from the same data, and a refused action shows the refusal (SPEC-0017).

Events: `EV_REVIVE` carries the channel length (new). `EV_REVIVE_END` is unchanged. `EV_ITEM_REFUSED` gets `REFUSE_NO_REVIVE_ITEM` (new).

## 5. Feel matrix

Sound for the stone belongs to #67. The SFX cells name the need, and #67 picks the cue.

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start, squadmate with stone | `Revive_Kneel_In` / `Down_Being_Revived` (as SPEC-0001) | A short stone cue (self); kneel cloth (others, 18 m). Cue chosen by #67 | Ring appears in stone colour (gold-blue) | `REVIVING {name}… 0% (HOLD F)`, 3 s | None: as SPEC-0001 |
| Start, stranger with stone | as above | A low stone cue (self); kneel cloth and a low hum (others, 18 m, enemies too). #67 | Ring in stone colour, dim | `REVIVING {name} (stranger)…`, 5 s | None: as SPEC-0001 |
| Loop / channel | `Revive_Loop` | Hum loop (self, others). #67 | Ring fills, soft motes | Percent fill from the sim's channel length | None |
| Success | `Get_Up` / `Revive_Kneel_Out` | Gasp and chime, as SPEC-0001; stone break cue (self). #67 | Heal flash | "+25% HP", "Healing stone used" toast | Self: colour returns over 0.5 s |
| Interrupted | `Revive_Kneel_Out` (fast) | Cut sting, as SPEC-0001 | Ring shatters red | Banner with the cause; "Stone kept" | None |
| Refused (stranger, no stone) | None: no channel starts | Soft denial click (self) | None: nothing happens in the world | Pinned refusal: "A healing stone is needed to revive a stranger" (SPEC-0017) | None |

Asset gaps (must exist before the ACs pass): the stone cues (#67 decides new or reused sounds in `sfxManifest.ts`), and the ring colour (a data value).

## 6. Acceptance criteria

Test harness: the downed rules that run in the gate are in `web/tests/feel/downed.spec.ts` over `Scenario`. The `combat_core` GoogleTest suite is not built (§1.1). So the sim ACs below go in the feel harness. Pablo decided to keep the sim ACs in the feel harness (§8, Q7).

Agreed rules:

1. **AC-1 (squadmate, no stone):** Given a downed squadmate within reach, and a reviver with no stone, when the reviver holds F, then the channel is 300 ticks → `web/tests/feel/downed.spec.ts`
2. **AC-2 (squadmate, stone):** Given a downed squadmate within reach, and a reviver who carries a stone, when the reviver holds F, then `EV_REVIVE` carries 180 and the revive completes on the start tick + 179 → `web/tests/feel/downed.spec.ts`
3. **AC-3 (stranger, no stone):** Given a downed stranger within reach, and a reviver who carries no stone, when a `revive` action arrives, then the sim refuses it with `REFUSE_NO_REVIVE_ITEM` and no channel starts → `web/tests/feel/downed.spec.ts`
4. **AC-4 (stranger, stone):** Given a downed stranger within reach, and a reviver who carries a stone, when the reviver holds V, then `EV_REVIVE` carries 300 and the revive completes on the start tick + 299 → `web/tests/feel/downed.spec.ts`
5. **AC-5 (consumption):** Given a completed stranger revive with a stone, then exactly 1 stone is removed. Given a completed 3 s squadmate revive with a stone, then exactly 1 stone is removed. Given an interrupted revive with a stone, then no stone is removed → `web/tests/feel/downed.spec.ts`
6. **AC-6 (carry rule):** Given a stone in a teammate's inventory and none in the reviver's, when the reviver sends `revive` on a stranger, then it is refused → `web/tests/feel/downed.spec.ts`

Existing rules, pinned with a stone:

7. **AC-7 (interrupts):** Given a stone revive, when each interrupt in §3.4 occurs, then `EV_REVIVE_END` names the cause and the stone count is unchanged → `web/tests/feel/downed.spec.ts`
8. **AC-8 (competing revive):** Given 2 revivers with stones on 1 downed squadmate, then the second `revive` is refused `busy`, and after the first completes exactly 1 stone is used in total → `web/tests/feel/downed.spec.ts`
9. **AC-9 (revive against execute):** Given a running finisher on a downed stranger, when a reviver with a stone starts a 300-tick revive, then the finisher completes first (90 ticks), the revive ends `gone`, and no stone is used → `web/tests/feel/downed.spec.ts`
10. **AC-10 (extraction while downed):** Given a stone revive on a downed player who is inside an open seam's radius when the seam extracts, then the revive ends `gone` and no stone is used → `web/tests/feel/downed.spec.ts`

Presentation and clients:

11. **AC-11 (client and sim agree):** Given each row of the §3.1 table, the client shows a prompt exactly when the sim accepts the action, and sends no action that the sim refuses → `web/tests/downedPresentation.spec.ts`, `web/tests/playtest_fixes.spec.ts`
12. **AC-12 (ring fill):** Given `EV_REVIVE` with 180 ticks, when 90 ticks have run, then the ring fill is 50% → `web/tests/downedPresentation.spec.ts`
13. **AC-13 (feel, presentation):** Given a stone revive, the trace shows the stone start cue and the stone-coloured ring → `web/tests/feel/client_trace.feel.ts`
14. **AC-14 (multiplayer and replay):** Given 3 clients, when client A revives client B with a stone, every client shows the 180-tick ring, and the replay of the raid gives the same checksum on native and WASM → `web/tests/feel/multiplayer.feel.ts`, `replays/revive_stone_squadmate.json` with `node wasm/verify_determinism.mjs`
15. **AC-15 (visual):** The ring and the downed state stay readable in the 3 project viewports with the stone colour → `web/tests/downed.visual.ts`
16. **AC-16 (playtest):** A tester can tell a 3 s stone revive from a 5 s normal revive by the ring and the sound, with the eyes closed.
17. **AC-17 (keys):** Given a downed stranger in reach, F sends `execute` with or without a stone. V sends `revive` only when the reviver carries a stone, and sends nothing without one. On a downed squadmate, F sends `revive` → `web/tests/playtest_fixes.spec.ts`

## 7. Test plan

- **Impact areas** (`make test-plan`): `combat_core` (downed, items), client input and keybinds (`web/src/sim/input.ts`, `web/src/meta/settingsStore.ts`), `poses/` (`items.json`, `raid.json`, `balance.json`), `wasm` bridge (`EV_REVIVE` value), client feedback (ring, prompt, refusal), `web/src/trace/`, visual suite.
- **Sim tests:** `web/tests/feel/downed.spec.ts`, new cases for AC-1 to AC-10. These extend the SPEC-0001 cases in the same file.
- **Client tests:** `web/tests/playtest_fixes.spec.ts` (AC-11, AC-17: the keys); `web/tests/downedPresentation.spec.ts` (AC-11, AC-12; replaces the current "no item is named" case); `web/tests/feel/client_trace.feel.ts` (AC-13); `web/tests/feel/multiplayer.feel.ts` (AC-14, both clients, run with `npm run test:feel:mp`); `web/tests/downed.visual.ts` (AC-15).
- **Replay:** `replays/revive_stone_squadmate.json`, checked by `node wasm/verify_determinism.mjs`.
- **Combined pass:** run once with the #67 and #68 presentation changes, because they touch the same ring and cues.
- **Manual playtest (5 steps):**
  1. Start a raid with 2 squadmates. Down one of them.
  2. Revive the squadmate with no stone. Time the channel. It must take about 5 s.
  3. Give the reviver a healing stone. Down the squadmate again. Revive. It must take about 3 s, and the stone must be used up.
  4. Down a stranger with no stone in the reviver's bag or belt. F must show the finisher. The stranger revive prompt must not appear.
  5. Give the reviver a stone. Hold V on the stranger. It must take about 5 s, and the stone must be used up. F must still show the finisher.

How each kind of AC is tested is in [`docs/testing/feel-harness.md`](../testing/feel-harness.md).

## 8. Out of scope / decisions

Decided. Every answer below is Pablo's:

- **Q1 — Use:** The healing stone is used up on each completed revive, squadmate or stranger. It is single-use, as the Arc Raiders defibrillator. (`consume_on_revive: true`.) Pablo, 2026-12-12. The GDD §3.3 text is updated to say so.
- **Q2 — "Enemy":** "Enemy" means a stranger: any player not on the downed player's team. Pablo, 2026-12-12.
- **Q3 — HP:** A stone revive restores the same 25% HP as a normal revive. Pablo, 2026-12-12.
- **Q4 — Source:** The healing stone is a random drop from a loot table in `poses/items.json`. (Pablo, 2026-12-11.)
- **Q5 — Carry:** "Carries" means the stone is in the bag or in a belt slot (`utility_1` to `utility_4`). A gear slot does not count. Pablo, 2026-12-12. Note: in the sim the belt slots are worn slots, so the earlier text "a worn slot does not count" was not exact.
- **Q6 — Keys on a downed stranger:** F stays the finisher. A stranger revive uses a second key (§3.3). Pablo, 2026-12-12.
- **Q7 — Test suite:** the sim ACs stay in the Vitest feel harness (`web/tests/feel/`). The `combat_core` GoogleTest suite is not restored for this work. Pablo, 2026-12-12.
- **Q8 — Bots:** an ally bot uses a carried stone for a squadmate revive by the same rule as a person ([SPEC-0023](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/specs/0023-practice-ally-bots.md)). No bot revives a stranger. Pablo, 2026-12-12.
- **Q9 — Second key:** V (§3.3). Pablo, 2026-12-12.

- **Q10 — Fog toggle:** removed. Players cannot turn fog of war off. Turning it off was a wallhack in local raids, because the client then drew rivals behind walls. Online, the host hides them only when its sight culling is on. Pablo, 2026-12-12. Done in `web/src` on 2026-12-12, with regression tests in `web/tests/full_map.spec.ts` and `web/tests/kitBar.spec.ts`. The test-only hooks (`setTorchFog`, `setLosOcclusion`, `setCameraOverview` in the QA API) stay for screenshots.

- **Q11 — Items during a revive:** the sim refuses every item move of a reviver with `busy` while its channel runs (§4 rule 6). Without this rule, a reviver could drop the stone during the channel, pick it up after, and use 1 stone many times. Pablo, 2026-12-12 (also the coordinator's provisional decision).
- **Q12 — Drop:** a trial value: the stone is listed 1 time in `chest_rich` draw 1 (1 in 6 rich chests; about 0.5 stones a raid on `citadel_grounds`). Rarity rare, value 120 gold, existing market rules. Pablo, 2026-12-12 (also the coordinator's provisional decision).

Out of scope: a self-revive item, the crawl time scale (SPEC-0001 AC-3), any change to damage on downed players, and the rescue-window experiments ([rescue-experiments.md](https://github.com/nycrew-studios/riftide/blob/3c23530e70b552bd9b004373e8ed1a264def5d36/docs/testing/rescue-experiments.md)). A value not yet set: the drop weight and the loot table (see §4).

## 9. Changelog

- 2026-12-11 — Draft. Decisions from Pablo: the item is called the healing stone; a stranger revive needs one carried; a squadmate revive takes 3 s with one; a stranger revive takes 5 s.
- 2026-12-11 — Decisions recorded for Q1 to Q5 (§8). Q4: the stone is a random loot-table drop. Q1, Q2, Q3 and Q5 are the proposed defaults, to confirm.
- 2026-12-11 — #71 audit at `8d15f1b` (§1.1). Agreed rules and proposed defaults are now in separate sections (§3.1, §3.2). Added the F-key conflict (Q6), the existing rules pinned with a stone (AC-7 to AC-10), client and sim agreement (AC-11), both clients and a replay (AC-14), the visual check (AC-15), and the refusal `REFUSE_NO_REVIVE_ITEM`. The sim ACs moved to the feel harness, because the C++ suite is not built (Q7). Q5 now names the belt slots.
- 2026-12-12 — Pablo's decisions: Q1 (the stone is used up on every completed stone revive, as the Arc Raiders defibrillator), Q6 (F stays the finisher; a stranger revive uses a second key) and Q7 (sim ACs stay in the feel harness). Added AC-17 (keys) and Q9 (the binding, with #69). GDD §3.3 updated.
- 2026-12-12 — Pablo's decisions: Q2, Q3 and Q5 confirmed (§3.2 is now agreed), Q8 (ally bots use a carried stone for a squadmate revive; no bot revives a stranger) and Q9 (the stranger revive key is V; touch gets a separate button). Added Q10: the fog-of-war toggle is on V today and must move.
- 2026-12-12 — Q10 decided by Pablo: the fog-of-war toggle is removed (V key, HUD button, dead Settings row). V is free for the stranger revive.
- 2026-12-12 — Accepted by Pablo. Every question in §8 is decided. The drop weight and the loot table are set in the code PR (§4).
