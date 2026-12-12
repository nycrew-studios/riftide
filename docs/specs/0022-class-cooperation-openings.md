# SPEC-0022: Class cooperation openings (Ranger mark, Swordmaster interrupt, Mage Nova cover)

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | (none yet) |
| Created | 2026-12-11 |
| GDD sections | §3.2 (fixed kits, innate passives), §3.3 (TTK, the face-check rule, downed state) |
| Tracking | [#70](https://github.com/nycrew-studios/riftide/issues/70). Coordinates with #68 (crowded-fight visibility), #69 (squad signals), #71 ([SPEC-0003](0003-healing-stone.md)), #72 ([SPEC-0023](0023-practice-ally-bots.md)) and epic #26. |

## 1. Problem

Gameplay review, 2026-12-11, `8d15f1b`: *"The Ranger marks a target, but the current 10% bonus belongs to the Ranger."* Each class has a kit move that can help an ally. No ally can see when that help is available, so nobody can act on it.

Code audit at `8d15f1b`:

- **Ranger, Hunter's Mark.** Each Ranger hit sets `mark_target` on the Ranger ([perks.cpp](../../combat_core/src/perks.cpp), `phase1_on_hit_landed`). The mark lasts `kInnateWindowTicks` = 240 ticks (4 s) after the last Ranger hit. Only the Ranger's own hits on that target get +10% (`phase1_damage_permille`, 100 ‰). Only the Ranger's own raid status shows `markTarget` ([combat_wasm.cpp](../../wasm/combat_wasm.cpp)). The window, the stack cap and the +10% are C++ constants in [perks.h](../../combat_core/include/combat/perks.h), not data.
- **Swordmaster, E (`zzz_sw_judgement`).** The startup is 16 ticks. A 2.3 m stagger burst lands at frame 18. A ring of 4 knockdown bursts (2.6–3.0 m, 1.75 m radius) lands at frame 34. The cooldown is 600 ticks (10 s). A stagger removes control for 40 ticks plus 5 ticks of hit-stop. A knockdown takes 12 + 20 + 24 ticks, and its get-up cannot be hit. Crowd-control diminishing returns apply: in an 8 s window, the second control lasts half as long, and the third is refused. No ally sees how long the target stays open.
- **Mage, R (`wz_nova`).** The startup is 13 ticks. A 3.8 m launch burst for 135 damage lands at frame 14 (a fuse of 2 ticks). It heals the Mage only (150 HP). The cooldown is 2400 ticks (40 s). The client draws windup telegraphs only from hitbox arcs ([hitFeedback.ts](../../web/src/feedback/hitFeedback.ts)), and Nova has no hitbox. So the 3.8 m boundary appears only when the hazard spawns, 2 ticks before the burst.
- **All 3 innate passives are personal.** Swordmaster pressure, Ranger mark and Mage resonance change only the owner's damage or mana.
- **Concentrated attacks are already fast.** In the review, 3 Swordmasters downed an idle 1,000 HP target in 65 ticks (1.08 s). 1 attacker took 211 ticks (3.52 s). An extra team damage multiplier would make this window shorter.

The ability-name mismatch in the HUD (R tooltips from the retired skill trees) is a separate fix. This spec uses the move ids that the sim binds in [actors.json](../../poses/actors.json).

## 2. References

| Game | What it does | What we take | What we skip |
|---|---|---|---|
| **League of Legends** (Braum passive) | One champion starts an effect. Allies complete it with their own hits. | An opening that one player starts and an ally can see and choose to use. | The extra stun. The opening uses the existing kit effects only. |
| **Apex Legends** (team scan) | A scan shows enemies to the whole squad for a short time. | The mark is shared information, not shared damage. | A reveal through walls. Our signal needs sight. |
| **Hunt: Showdown** | Sound and sight decide what a team knows. | An ally sees the signal only with line of sight to the target. | (none) |

## 3. Player-facing behaviour

### 3.1 Rules for every class

- Kits stay fixed from level 1. This spec adds no move, no cooldown change and no damage change.
- No automatic team damage multiplier. An ally gets information and time, not a bonus.
- An ally sees a signal only while the ally has line of sight to the target. Rock and smoke break sight. A Vision Flare of the ally's team gives sight, as for any other target.
- Solos have no allies. Each personal effect stays as it is today.
- Teams with repeated classes work the same way. Each signal belongs to its owner.

### 3.2 Ranger: a mark that allies can see

- **Who and when:** a Ranger hits a rival. The sim sets the mark, as today.
- **Signal:** each squadmate of the Ranger with line of sight to the marked target sees a mark glyph on the target and the time left. When the squadmate loses sight, the glyph goes out at once. It comes back when sight returns while the mark runs.
- **No extension:** a hit by a squadmate does not extend or refresh the mark. Only the Ranger's own hits refresh it, as today (Pablo, 2026-12-12).
- **Personal bonus:** unchanged. A Solo Ranger plays as today.
- **The marked player:** sees a "Marked" tag on the player's own HUD, but not who marked the player, while the Ranger has sight (Pablo, 2026-12-12). The player can break sight with rock or smoke. The mark ends 240 ticks after the last Ranger hit.
- **Repeated Rangers:** each Ranger has 1 mark. 2 Rangers can mark 2 targets, or the same target. One glyph shows on a target that 2 Rangers marked. Each Ranger's bonus counts only on that Ranger's hits.

### 3.3 Swordmaster: an interrupt that allies can see

- **Choice to teach:** open a fight with E, or keep E to stop a rival who chases an ally. The cooldown (10 s) makes this a real choice.
- **Signal:** when E staggers or knocks down a rival, each squadmate with sight sees an "open" ring on the rival. The ring empties over the ticks of lost control that are left. The ring shows the real length, so a second control under diminishing returns shows a shorter ring.
- **Demonstration:** a rival chases an ally who retreats. The Swordmaster uses E on the rival. The ally gains distance while the rival has no control.
- **Opponent response:** the 16-tick startup is readable. The chaser can dodge through the burst with i-frames, or stop outside 2.3 m and wait for the cooldown. Diminishing returns stop a chain of controls.

### 3.4 Mage: Nova that covers a revive

- **Choice to teach:** use Nova at a doorway to push rivals away from a revive, not only for damage.
- **Signal:** from the first frame of the cast to the burst, all players who can see the Mage see the 3.8 m boundary on the ground. Rivals see it too, because it is a warning they can answer.
- **Demonstration:** a squadmate revives an ally behind a doorway. The Mage stands in the doorway. A rival enters the 3.8 m circle. Nova launches the rival. The revive completes.
- **Opponent response:** the rival can wait outside the circle until Nova is spent, bait Nova with a feint, or use a second route. Nova has a 40 s cooldown, so a rival who waits gets a window.

### 3.5 What other players see

| Viewer | Ranger mark | Swordmaster open ring | Nova boundary |
|---|---|---|---|
| Owner | As today (own raid status) | Own target | Own circle |
| Squadmate with sight | Glyph and time left | Ring and time left | Circle |
| Squadmate without sight | Nothing | Nothing | Nothing |
| Marked or controlled rival | "Marked" on self only | Own control state, as today | Circle |
| Other rivals | Nothing | Nothing | Circle, if they see the Mage |
| Spectator | What the spectated player sees | Same | Same |

## 4. Rules & tunables (sim)

The rules below change no combat outcome. They move 3 constants to data and add read-only queries and events.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Innate window | `poses/balance.json` · `passives.innate.window_ticks` (new) | 240 (4 s) | 60–600 | Today `kInnateWindowTicks` in `perks.h`. Move it to data with no change in value. |
| Innate stack cap | `poses/balance.json` · `passives.innate.max_stacks` (new) | 3 | 1–5 | Today `kInnateMaxStacks`. No change in value. |
| Mark bonus | `poses/balance.json` · `passives.ranger_mark.bonus_permille` (new) | 100 | 0–200 | Today a literal in `phase1_damage_permille`. Owner's hits only. |

Rules the sim enforces:

1. **Mark state is readable.** For each Ranger, the sim exposes the mark target and the ticks left. This is a read-only query. It changes no state and no checksum.
2. **Sight for a signal.** The sim exposes a read-only query: does team T have sight of actor A now? It uses the same tests as the bots: `line_clear`, smoke clouds (`sight_clear_with_gadgets`) and team flares (`actor_revealed_by_flare`). The client uses only this query to show a signal. The client does not compute sight.
3. **Control time is readable.** The client gets the lost-control ticks from the existing `EV_HIT` reaction and the reaction data. No new rule.
4. **Nova telegraph.** The client starts the boundary from the existing move start of `wz_nova`. No new rule.

Events:

- `EV_MARK` (new): owner, target, ticks. Emitted when a Ranger hit sets or refreshes a mark.
- `EV_MARK_END` (new): owner, target, cause (`expired`, `replaced`, `target_down`, `target_out`). The client hides the glyph.
- Online play: the host sends `EV_MARK` and `EV_MARK_END` only to peers whose team has sight of the target, through the existing visibility filter in [raid_host.cpp](../../netcode/src/raid_host.cpp). Confirm that the filter can gate an event by its target before implementation (§8, Q4).

## 5. Feel matrix

Sound and tactical cues for these signals belong to #67 (sound) and #69 (pings). This spec adds no sound and no ping. The cells say so.

| Phase | Animation (self / others see) | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Mark set | Existing bow hit | None new: #67 owns any mark cue | Glyph over the target for squadmates with sight | Ranger: as today. Squadmate: glyph and time left. Target: "Marked" tag | None: a mark is not urgent enough for camera |
| Mark loses sight | None: the target moves out of sight | None: silence is the signal | Glyph goes out at once | Glyph removed | None |
| Mark ends | None | None | Glyph fades over 6 ticks | Glyph removed | None |
| Interrupt lands | Existing stagger or knockdown | Existing hit sounds | "Open" ring on the rival for squadmates with sight | Ring empties over the control ticks left | Existing hit-stop |
| Interrupt ends | Rival recovers | None: the recovery animation shows it | Ring gone | Ring removed | None |
| Nova cast start | Existing `wz_nova` cast | Existing cast sound | 3.8 m boundary on the ground, with a dark edge on pale floors (#68) | None | None |
| Nova burst | Existing launch | Existing burst | Boundary closes into the burst | None | Existing hit-stop |

## 6. Acceptance criteria

Test harness at `8d15f1b`: the `combat_core` GoogleTest suite is not built by `make` or CI (`-DCOMBAT_TESTS=OFF`), and its script folder `game/tests/scripts/` does not exist. So the sim criteria below use the harness that runs today:

- **Behaviour:** a new `web/tests/feel/teamCombat.spec.ts` over `Scenario` (`web/tests/feel/scenario.ts`).
- **Determinism:** a named replay `replays/team_combat_<case>.json` for each case. `node wasm/verify_determinism.mjs` compares the native and WASM checksums.

1. **AC-1 (data, no change):** Given the new `passives.*` keys at their defaults, when the 4 existing replays run, then every checksum is unchanged → `node wasm/verify_determinism.mjs`, `web/tests/wasm.spec.ts`.
2. **AC-2 (mark event):** Given a Ranger who hits a rival, then `EV_MARK` carries the owner, the target and 240 ticks, and `EV_MARK_END expired` follows 240 ticks after the last Ranger hit → `teamCombat.spec.ts`, `replays/team_combat_ranger_mark.json`.
3. **AC-3 (sight):** Given a squadmate with rock between it and the marked target, then the team-sight query is false. With a clear line it is true. Inside a smoke cloud it is false. With a team flare on the target it is true → `teamCombat.spec.ts`.
4. **AC-4 (no team multiplier):** Given a marked target, then a Ranger hit scales by 1100 ‰ and a squadmate hit scales by 1000 ‰ → `teamCombat.spec.ts`.
5. **AC-5 (no extension):** Given a marked target, when only squadmates hit it, then the mark ends 240 ticks after the last Ranger hit, as with no squadmate hits → `teamCombat.spec.ts`, `replays/team_combat_ranger_mark.json`.
6. **AC-6 (Solo and repeated classes):** Given a Solo Ranger, then the damage and the mark are the same as today. Given 2 Rangers on 1 target, then each bonus counts only on its owner's hits → `teamCombat.spec.ts`.
7. **AC-7 (Swordmaster interrupt):** Given a rival who chases a retreating squadmate at run speed, when the Swordmaster's E lands a stagger, then the rival has no control for at least 45 ticks and the gap between rival and squadmate grows by at least the distance of 40 ticks at run speed → `teamCombat.spec.ts`, `replays/team_combat_sword_interrupt.json`.
8. **AC-8 (Swordmaster counter):** Given the same chase, when the rival dodges inside the E startup, then `EV_EVADE` fires, no stagger lands, and the chase continues → `teamCombat.spec.ts`, `replays/team_combat_sword_interrupt_dodged.json`.
9. **AC-9 (Mage Nova covers a revive):** Given a revive channel behind a doorway and a Mage in the doorway, when a rival enters 3.8 m and the Mage uses Nova, then the rival is launched and the revive ends `done` → `teamCombat.spec.ts`, `replays/team_combat_mage_nova_revive.json`.
10. **AC-10 (Mage counter):** Given the same scene, when the rival waits outside 3.8 m until the Nova burst and then attacks the reviver, then the revive ends `hit` → `teamCombat.spec.ts`, `replays/team_combat_mage_nova_waited.json`.
11. **AC-11 (signals on the client):** Given AC-2, AC-7 and AC-9, the client trace shows the mark glyph only while the team-sight query is true, the open ring for the control ticks, and the Nova boundary from the cast start → `web/tests/feel/client_trace.feel.ts`.
12. **AC-12 (online filter):** Given 2 squads online, when a Ranger marks a rival that the other squad cannot see, then no peer of that squad gets `EV_MARK` → `web/tests/feel/multiplayer.feel.ts`.
13. **AC-13 (human playtest):** A 3v3 session follows §7. Record rounds with voice chat and rounds without voice chat.
14. **AC-14 (marked player):** Given a marked player and a Ranger with sight, the marked player's HUD shows "Marked" with no owner name. When the Ranger loses sight, the tag goes out → `web/tests/feel/client_trace.feel.ts`

## 7. Test plan

- **Impact areas** (`make test-plan`): `combat_core` (perks, sight query, new events), `poses/balance.json`, `wasm` bridge (events, queries), `netcode` (event filter), client HUD and feedback (glyph, ring, boundary). The 3-viewport visual suite runs because the HUD changes.
- **New tests:** `web/tests/feel/teamCombat.spec.ts`, the `replays/team_combat_*.json` files in §6, and client cases in `client_trace.feel.ts` and `multiplayer.feel.ts`.
- **Human 3v3 playtest (one session, 4 steps):**
  1. Play 4 rounds of 3v3 with mixed teams, then 4 rounds with 3 Rangers against a mixed team. Keep gear equal.
  2. Play half of the rounds with voice chat (players can talk) and half without voice chat (only the game's signals and pings). Change the order between groups.
  3. Count for each round: hits by squadmates on a marked target inside the window, chases that an E stopped, revives that a Nova covered, and the counters (dodge, wait, flank).
  4. Ask each player which teammate opened a kill or saved a revive.
- **Voice chat** means the players talk to each other (in the game or on an external app). Without it, a team must coordinate only with what the game shows: these signals and the pings of #69.
- **Goal (Pablo, 2026-12-12):** players coordinate easily without voice chat, through pings and these signals. Voice chat is expected to be faster, because players react sooner. The playtest measures the time from a mark, an interrupt or a Nova to the first ally action, with and without voice chat. A large gap without voice chat points to a signal or ping problem (#69, #68), not to a need for more power.

## 8. Out of scope / open questions

Proposals in this spec are not agreed. Nothing here changes player behaviour before Pablo agrees.

- [x] **Q1:** Allies see the mark. Ally hits do not extend it. There is no extension variant. Pablo, 2026-12-12. Issue #70 asked to compare a signal alone with one ally extension. This decision replaces that comparison.
- [x] **Q2:** Players must coordinate easily without voice chat, through pings. Voice chat may be faster. The playtest compares both (§7). Pablo, 2026-12-12.
- [x] **Q3:** The marked player sees "Marked". It gives a counter (break sight). Pablo, 2026-12-12.
- [ ] **Q4 (netcode):** Can the host filter an event by the sight of its target, not of its actor? If not, the glyph sends a target id that is culled, and this needs a small netcode change.
- [ ] **Q5 (Pablo):** Does a squadmate see the Swordmaster ring and the Ranger glyph on monsters too, or only on rival players? Proposed: on both.
- [ ] **Q6 (art, #68):** One glyph shape for the mark and one ring shape for the opening, with a dark edge on pale stone.

Out of scope: new moves, damage or cooldown changes, sound cues (#67), pings and ally ultimate readiness (#69), HUD ability names, bot use of these signals ([SPEC-0023](0023-practice-ally-bots.md)).

## 9. Changelog

- 2026-12-11 — Draft from issue #70 and the 2026-12-11 gameplay review. Code audit at `8d15f1b`.
- 2026-12-12 — Q3 decided by Pablo: the marked player sees "Marked" (AC-14). "Voice" now reads "voice chat" (players who talk to each other). Q1 and Q2 stay open.
- 2026-12-12 — Q1 and Q2 decided by Pablo: signal only, no ally extension (the extension variant, its 2 tunables and its rule are removed; AC-5 now checks that ally hits do not extend the mark); the goal is easy coordination without voice chat through pings.
