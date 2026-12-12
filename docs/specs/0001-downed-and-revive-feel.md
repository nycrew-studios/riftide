# SPEC-0001: Downed, revive & finisher feel

| Field | Value |
|---|---|
| Status | Accepted |
| Owner | Pablo |
| Reviewers | Hiran (animation/combat), art (clips), audio |
| Created | 2026-12-10 |
| GDD sections | §3.3 "Downed State & Physical Squad Recovery" |
| Tracking | (none yet) |

## 1. Problem

Playtest note (Pablo, 2026-12-10): *"The animations for when you down an enemy, or when you're reviving a friend, or anything like that, don't really exist. It's more like just hold the button and it does it."*

The sim is already complete and Arc Raiders-shaped ([downed.cpp](../../combat_core/src/downed.cpp)). Its timings: a 60 s bleed-out, a 0.45 m/s crawl, a 5 s revive that has to be done standing still (any interrupt cancels it), the player getting back up at 25% HP, and a 1.5 s hold to give up. It also lets strangers revive. **The presentation is what's missing.** The 2026-12-10 survey found:

- **No clips** for fall-to-down, crawl, the revive kneel, or getting up. Downed GLTF heroes play `Hit_A`/`Stunned`, the reviver plays `Idle`, and a crawling hero is a static "lying" pose sliding across the floor ([gltfActors.ts:603](../../web/src/actors/gltfActors.ts), [animTracks.ts:217](../../web/src/actors/animTracks.ts)).
- **No sound** for going down when it's an ally or a rival, nothing for the revive start or the channel loop, and the revive *success* reuses `potion_drink.ogg`. `EV_REVIVE` is ignored ([main.ts:1485](../../web/src/main.ts)).
- **Progress is shown as text only**: "REVIVING n%". There's no world-space ring for the reviver, the downed player, or anyone nearby.
- **Finishing a downed enemy is just normal light attacks.** `HIT_DOWNED` isn't read by the client, so the last hit has no weight.
- `EV_DOWN_OUT` always shows "BLED OUT", even when the player was finished or gave up ([main.ts:1729](../../web/src/main.ts)).
- **Client and sim disagree on who can be revived:** the client only targets the hero's **own team** within 2.25 m, while the sim allows **any** standing player within 2.0 m ([main.ts:522](../../web/src/main.ts) vs [downed.cpp:15](../../combat_core/src/downed.cpp)).

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Arc Raiders** | Downed players drop with a pained vocal, crawl slowly (and crawling costs bleed time), can still call an extract, and can be revived by anyone, strangers included. Reviving is a committed, stationary kneel with an audible medical sound. Bandages slow the bleed. | Vocal on down; a crawl that matters; stranger revives as a social moment; a stationary kneel with a loop sound. |
| **Apex Legends** | Knockdown, a crawl animation, a "revive me" ping. The reviver's animation is visible to everyone, and a ring fills over both players. Finishers are an optional, long, punishable cinematic. | A world-space ring visible to everyone nearby. A ping from the downed player. A finisher that is **optional** and costs time. |
| **Hunt: Showdown** | Revive is a hold with a distinct audio cue that enemies can hear, so it's a tactical sound. | The revive loop is audible to enemies within range, which creates risk and reward. |

## 3. Player-facing behaviour

### 3.1 Going down
- **Self:**
  - The camera eases in ~10% and the screen desaturates toward greyscale as the bleed pool drains.
  - Audio is low-passed and a heartbeat loop runs; it gets faster below 15 s.
  - A pained vocal plays (per class, ~0.6 s).
  - The HUD shows the bleed ring, "Hold F: Give up", and a new "**Hold G: Call for help**" that pings the hero's location to the squad.
  - Amended by [SPEC-0017](0017-action-bar-and-pinned-refusals.md) §3.1: the self-HUD bleed ring is now the downed bar in the action bar. Hold F and Hold G are unchanged.
- **Others:**
  - Every player within 25 m hears the vocal plus a body-hit-floor thud.
  - **Allies** get a revive icon above the body visible through walls, a pulsing minimap pip, and the voice line "X is down!".
  - **Rivals** see the fall and a downed nameplate tint.
- **Animation:** `Down_Fall` (≈0.8 s, a one-shot to the ground) → `Down_Idle` (lying, breathing) ↔ `Down_Crawl` (looped, played at the sim's crawl speed).

### 3.2 Reviving
- **Prompt:** "[Hold F] Revive {name}" for squadmates. "[Hold F] Revive {name} (stranger)" for others, because the sim already allows it.
- **Channel (5 s):**
  - The reviver snaps to face the target and plays `Revive_Kneel_In` → `Revive_Loop`. The target plays `Down_Being_Revived`.
  - A world-space ring fills under the pair and **is visible to everyone in view**.
  - A loop sound plays (cloth, a breath, a soft arcane hum), audible to all within 18 m.
  - Any movement or attack cancels the channel (sim rule, unchanged).
- **Success:** a chime and the target's gasp, `Get_Up` (≈1.0 s, during which the target can't act, as the sim's existing `RP_GETUP` already enforces), and a brief "+25% HP" heal flash. The reviver plays `Revive_Kneel_Out`.
- **Interrupted:** the ring shatters red, a record-scratch-style cut, and the banner names the cause ("Moved", "Hit", "Out of reach").

### 3.3 Finishing a downed enemy
- Normal hits keep draining the pool, as today.
- Each drain hit on a downed target plays a heavier thud and its own impact SFX, and shows the pool as a shrinking bar on the nameplate.
- **Execute finisher:** holding F on a downed *rival* runs a 1.5 s committed finisher. The executor is rooted, and it can be interrupted the same way as a revive. It empties the pool and plays a class-specific animation and sound. This is the Apex model: stylish but costly. It needs a new sim action (§4).
- **Down-out banner tells the truth:** "Finished by {killer}", "Bled out", "Gave up", or "Extracted".

## 4. Rules & tunables (sim)

The sim rules don't change for 3.1 and 3.2. The work is presentation plus two data fixes:

| Change | Where | Notes |
|---|---|---|
| Revive target search matches the sim: any downed player within `down.revive_reach_m` | `web/src/main.ts:522` | Read the reach from the bundle, not a hard-coded 2.25 m. |
| Forward `drink_start`/`drink_heal`-style move events and `EV_REVIVE` detail to the client | `wasm/combat_wasm.cpp:108` | Needed to start the kneel exactly on the channel's start tick. |
| `EV_DOWN_OUT` detail drives the banner text | `web/src/main.ts:1729` | `finished / bled_out / gave_up / raid`. |
| `execute` raid action: a channel of `down.execute_ticks` (default 90) | `combat_core/src/downed.cpp`, `poses/raid.json` | Same interrupt rules as revive. On completion it calls `end_down(..., DOWN_OUT_FINISHED)`. |
| Crawling costs bleed time: pool drain ×`down.crawl_bleed_permille` (default 1500, bounds 1000–5000) while the crawl input is held | `downed.cpp`, `raid.json` | The Arc Raiders "don't scoot" rule. The bleed ring shows the faster drain while crawling. |

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Go down | `Down_Fall` → `Down_Idle` | Class vocal + floor thud (25 m) | Dust puff | Self: bleed ring, give-up and call-help prompts. Allies: icon through walls, minimap pulse | Self: zoom-in, desaturation, low-pass, heartbeat. Rumble |
| Crawl | `Down_Crawl` at sim speed | Drag/scrape loop (8 m) | Blood/dirt smear decal (fades) | Bleed ring | none |
| Revive start | `Revive_Kneel_In` / `Down_Being_Revived` | Kneel cloth + "Hold on…" voice line | Ring appears under the pair | Ring for everyone in view; reviver sees "Reviving {name}" | Reviver: slight zoom |
| Revive loop | `Revive_Loop` | Hum/breath loop (18 m, enemies too) | Ring fills, soft motes | Both players see the ring | none |
| Revive done | `Get_Up` / `Revive_Kneel_Out` | Gasp + chime | Heal flash | "+25% HP", toast "Revived by {name}" | Self: colour returns over 0.5 s |
| Revive cut | Kneel out (fast) | Cut sting | Ring shatters red | Banner with the cause | none |
| Finish (hit) | Normal swing + downed flinch | Heavy thud | Bigger blood burst | Nameplate pool bar | Hitstop tier +1 |
| Down-out | `Death_A` from lying | Death vocal | none | Truthful cause banner | Self: fade to spectate |

## 6. Acceptance criteria

1. **AC-1:** Given a downed rival or stranger within 2.0 m, when a player holds F, then a `revive` raid action is sent and the sim accepts it. Test: `web/tests/playtest_fixes.spec.ts` plus the existing sim revive test.
2. **AC-2:** Given `EV_DOWN`, the client starts `Down_Fall` on that actor within 1 frame and plays the down vocal positioned at the actor. Test: `web/tests/combatSfx.spec.ts` (event → cue map) and `animBlend.spec.ts` (clip selection).
3. **AC-3:** Given a crawling downed actor, the crawl clip plays at a time scale of `speed / clip_speed` with an error under 10%. Test: `animBlend.spec.ts`.
4. **AC-4:** Given `EV_REVIVE`, every client with the pair in view renders the ring, and its fill equals (ticks elapsed / `revive_ticks`). Test: unit test for the ring model.
5. **AC-5:** Given `EV_DOWN_OUT` with detail `finished`, the banner reads "Finished by {killer}". Test: unit test.
6. **AC-6:** Every row of §5 has an asset id in `sfxManifest.ts` and a clip in the clip catalog. Test: a lint test in `web/tests/combatSfx.spec.ts`.
7. **AC-7:** Given a downed rival within reach, when a player holds F for `down.execute_ticks`, then `EV_DOWN_OUT finished` fires credited to the downer, and any interrupt (move, hit, command, reach) ends it with the target still down. Test: `combat_core/tests/downed_test.cpp`.
8. **AC-8:** Given two downed players with equal pools, one crawling and one still, after 600 ticks the crawler's pool is lower by the `crawl_bleed_permille` ratio. Test: `downed_test.cpp`.
9. **AC-9 (playtest):** In a 2-player session, a tester can tell with their eyes closed that a teammate went down and that a revive is in progress.

## 7. Test plan

- **Impact areas:** client actors and feedback (Vitest + 3-viewport Playwright), `wasm` bridge (event forwarding), and the asset pipeline (new clips). The sim is touched by the execute action and the crawl bleed cost (`combat_core` tests plus the WASM determinism gate).
- **Clips:** add `Down_Fall`, `Down_Idle`, `Down_Crawl`, `Down_Being_Revived`, `Revive_Kneel_In/Loop/Out` and `Get_Up` to the shared rig via `asset_pipeline/manifest.json` (Cascadeur MCP pipeline) so every class inherits them.
- **Playtest script:**
  1. Get downed by a rival bot and crawl 5 m.
  2. Have an ally revive you, then interrupt the revive by moving.
  3. Revive a stranger.
  4. Finish a downed rival.
  5. Give up.

## 8. Out of scope / open questions

**Decided (Pablo, 2026-12-11):**
- [x] The execute finisher is in scope (§3.3, §4).
- [x] Crawling drains the bleed pool faster (`crawl_bleed_permille`).
- [x] Enemies hear the revive loop (18 m).

**Open:**
- [ ] **Art:** Can the KayKit-based heroes share one downed/revive clip set, or does each base need its own?
- [ ] A self-revive item (Arc Raiders-style) is out of scope and would be its own spec.

## 9. Changelog

- 2026-12-10: Draft, from the gameplay feel review.
- 2026-12-11: Accepted. Execute finisher, crawl bleed cost and audible revives decided in scope (GDD §3.3, gdd-changes 2026-12-11).
- 2026-12-11: AC-3, AC-7 and AC-8 implemented. `execute` raid action and channel (`combat_core/src/execute.cpp`), `EV_EXECUTE` / `EV_EXECUTE_END` forwarded to the client, `down.execute_ticks = 90` and `down.crawl_bleed_permille = 1500` in `poses/balance.json`. `revive_stop` (F released) ends either channel. A squadmate is refused (`squadmate`). A finisher is refused (`busy`) while a revive runs on the target (Pablo, 2026-12-11); a revive may still start under a running finisher. The crawl clip's rate is the measured ground speed over the clip's own speed.
- 2026-12-11: Superseded in part by [SPEC-0003](0003-healing-stone.md). A stranger revive now needs a carried healing stone. The squadmate revive with a stone takes 3 s. The rule in §3.2 and AC-1 (stranger) no longer holds.
- 2026-12-11: §3.1 points to the SPEC-0017 amendment (the bleed ring is the downed bar in the action bar).
- 2026-12-12: Superseded in part by [SPEC-0003](0003-healing-stone.md) §3.3. F on a downed stranger stays the finisher. A stranger revive (with a healing stone) uses V. The prompt "[Hold F] Revive {name} (stranger)" in §3.2 no longer holds.
