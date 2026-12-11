# SPEC-0002: Heal-over-time consumables

| Field | Value |
|---|---|
| Status | Implemented |
| Owner | Pablo |
| Reviewers | Haran (combat pacing overlap) |
| Created | 2026-12-10 |
| GDD sections | §3.3 Combat pacing & TTK, §4.1 Tactical Belt |
| Tracking | (none yet) |

## 1. Problem

Playtest note (Pablo, 2026-12-10): *"Potions are instant when in reality they should probably be a slow increase of HP over time."*

There are currently **two separate heal paths**, and both heal 300 HP in a single tick:

- **Belt key → `CMD_TONIC`**: the `drink_tonic` move ([poses/moves/drink_tonic.json](../../poses/moves/drink_tonic.json)) runs 50 frames and heals on frame 30 (0.5 s). The animation is a procedural arm-lift pose. GLTF heroes have no drink clip, so they fall back to `Idle`.
- **Utility slot → `USE_UTILITY` / `GADGET_HEAL_POTION`** ([gadgets.cpp:207](../../combat_core/src/gadgets.cpp)): an **instant** +300 HP with no channel, no animation, and no sound. The client falls back to this path when `useConsumableSlot` doesn't send a tonic ([main.ts:1035](../../web/src/main.ts)).

A heal of 300 HP is roughly 30–35% of an 850–1000 HP hero. Drinking mid-fight therefore works as a "win the trade" button: it wipes out a full light-attack chain, and the attacker sees nothing besides a number. Because the heal lands at once, nothing exists to counter-play (no way to interrupt it, burst through it, or punish it). The HP bar also jumps instead of filling, so the heal has no felt weight.

## 2. References

| Game | What it does | What we take |
|---|---|---|
| **Arc Raiders** | Bandage: 1.5 s apply, then about 2 HP/s for 10 s. Higher tiers raise the rate rather than the duration. Instant heals (Vita Shot, Defibrillator) are a rarer, separate tier. | A short commitment to apply, then healing over time, with tiers scaling the rate. Instant heals are kept as a rare tier. |
| **Path of Exile / Diablo IV** | Life flasks recover over a duration. The "instant" property is an affix. | Over-time healing reads well in top-down. "Instant" is an item property, not the default. |
| **Dark and Darker** | Potions heal over time, the drinker is slowed while drinking, and a hit doesn't cancel the effect once it is drunk. | Slow the drinker while drinking. A hit cancels the *drink* but not the *effect*. |
| **Escape from Tarkov** | Med items have a use time, the user moves slowly, and the item is consumed only when use completes. | Consume the item on completion, not on press (our current rule already does this). |

## 3. Player-facing behaviour

- **Drink (commit):** Pressing `1` (or the belt slot) starts a drink of about **0.75 s**. The hero can **walk at 50% speed** but can't attack, cast, sprint, or dodge. A hit with a reaction (stagger or above), or any attack/cast/dodge input, cancels the drink, and in that case **the potion is not consumed**.
- **Regen (effect):** When the drink completes, the potion is consumed and a **regen effect** starts. It heals `heal_total` evenly over `heal_ticks` (default **300 HP over 5 s**, which is 60 HP/s). During regen the hero is free to act. Taking damage **does not** cancel the regen. The pacing gives the opponent the counter-play: out-damaging 60 HP/s is easy in a committed fight and hard when kiting.
- **Stacking:** Drinking again during regen **restarts the timer and keeps the larger of (the remaining HP, a fresh full dose)**. The two doses never add up, so chain-drinking won't make someone unkillable.
- **Full health:** The drink is refused at full HP, as today ([items.cpp `belt_heal_full`](../../combat_core/src/items.cpp)). A drink started while regen would already top the hero off is allowed.
- **Downed:** Going down ends the regen.
- **What others see:** Enemies and allies see the drink animation and a green regen shimmer on the drinker's health bar, so a heal can be read at a glance.

## 4. Rules & tunables (sim)

**There is one heal path.** `GADGET_HEAL_POTION` stops healing directly and instead starts the `drink_tonic` move, which makes `drink_tonic` the only place a potion is drunk. In that move, the existing heal block changes from "heal on frame" to "start regen on frame". The new tunables live on the potion item in `poses/items.json`, because the item defines the effect and the move defines the animation. That lets tiers differ by rate, as Arc Raiders does.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Drink length | `poses/moves/drink_tonic.json` · phases | 45 frames (startup 30, recovery 15) | 1–240 | The heal frame stays the commit point. |
| Walk while drinking | `drink_tonic.json` · `cast_walk_permille` (existing key, replaces the proposed `move_speed_permille`) | 500 | 0–1000 | 0 is the current behaviour, rooted in place. Thousandths of the run speed. |
| Total heal | `poses/balance.json` · `drink_tonic.heal.amount`, mirrored by `poses/items.json` · `stats.heal` | 300 | 1–100000 | Already exists. Spawn refuses a potion that differs from its drink (#603). |
| Regen length | `poses/balance.json` · `drink_tonic.heal.ticks` (new), mirrored by `poses/items.json` · `stats.heal_ticks` (new) | 300 (5 s) | 1–3600 | 1 means instant, the rare "Vita" tier. Spawn refuses a potion that differs from its drink, as for `heal`. |
| Restack rule | `poses/raid.json` · `regen.stack` (new) | `"refresh_max"` | `refresh_max` | Only one value until a second one is needed. |

The sim emits:

- `EV_HEAL` on the commit frame, with `detail = heal_total`, so it still serves as the "a potion was drunk" signal.
- New `EV_REGEN_TICK`, which is **not** emitted every tick: once a second of regen, with the health still to come and the ticks left. The client interpolates instead.
- New `EV_REGEN_END`, with a detail of `done | downed | replaced`.

Health gained per tick uses integer math: `floor(total * (k+1) / ticks) - floor(total * k / ticks)`, so the sum equals `total` exactly and the result stays deterministic.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start | `tonic_drink` pose with the upper body blended over the walk cycle | Cork pop (self 100%, others within 12 m) | Vial glint | Belt slot shows a radial fill for the drink time | none |
| Channel | Head tilts back, swallow | Gulp | none | Same radial fill | none |
| Commit | Wipe mouth / exhale | Soft "glow" chime | Green motes rise from the feet | HP bar: a ghost segment shows the incoming heal, and the real bar fills toward it over `heal_ticks` | Light rumble on touch |
| Regen | Locomotion as normal | Quiet looping heartbeat-calm shimmer (self only) | Faint green rim light | Small regen icon with a countdown by the HP bar. The ally nameplate bar also shimmers | none |
| Interrupted | The stagger reaction plays | Glass clink | none | The slot flashes red: "Interrupted (potion kept)" | none |

## 6. Acceptance criteria

1. **AC-1:** Given a hero at 400/850 HP, when the drink commits, then `heal_ticks` later the hero is at 700 HP, and at no tick in between is the HP higher than the linear schedule allows. Test: `combat_core/tests/regen_test.cpp`.
2. **AC-2:** Given a drink in startup, when the hero takes a staggering hit, then the drink ends, the belt count is unchanged, and no regen starts. Test: `combat_core/tests/regen_test.cpp`.
3. **AC-3:** Given regen is running, when the hero takes damage, then the regen continues. Test: `regen_test.cpp`.
4. **AC-4:** Given regen with 120 HP remaining, when a second potion commits, then the remaining regen becomes 300 HP over 300 ticks, not 420. Test: `regen_test.cpp`.
5. **AC-5:** Given regen is running, when the hero goes down, then `EV_REGEN_END downed` fires and no further health is gained. Test: `downed_test.cpp`.
6. **AC-6:** Given a potion in a utility slot, when it is used through `USE_UTILITY`, then the `drink_tonic` move starts. No health is gained on the press tick. Test: `regen_test.cpp`.
7. **AC-7:** Given a recorded replay, when it is replayed, the replay hash is identical. Test: the existing determinism gate (`wasm/verify_determinism.mjs`).
8. **AC-8:** The HP bar shows the ghost segment and fills smoothly. Test: a manual playtest check, plus a `web/tests` HUD screenshot at the three viewports.

## 7. Test plan

- Impact areas: `combat_core` (sim + WASM rebuild), `poses` data, the HUD (3-viewport Playwright).
- New tests: `regen_test.cpp`. Extend the existing replay corpus with one regen replay.
- Playtest script:
  1. Drink at half HP and watch the bar fill.
  2. Have a friend hit you mid-drink. The potion should be kept.
  3. Drink twice in a row. The heal should not double.
  4. Drink, then get downed during the regen.

## 8. Out of scope / open questions

**Decided (Pablo, 2026-12-11):**
- [x] 300 HP over 5 s is the default.
- [x] Drinking slows the hero to a walk (`move_speed_permille` 500). It does not root.

**Open:**
- [ ] **Pablo:** should an instant "Vita" tier exist at launch, or later? (Non-blocking: `heal_ticks = 1` already supports it.)
- [ ] **Haran:** sanity-check 60 HP/s against the combat rework's DPS once it lands. Retune within the bounds in §4.
- [ ] Healing a teammate with a potion (Arc Raiders alt-fire) is out of scope here. It would be a candidate SPEC-00xx.

## 9. Changelog

- 2026-12-10: Draft, from the gameplay feel review.
- 2026-12-11: Accepted with the 300 HP / 5 s default and a walk-slow while drinking (GDD §4.1, gdd-changes 2026-12-11).
- 2026-12-11: Implemented. Decisions made while building, none of them a change to design intent:
  - **Where the tunables live.** The dose and its length are the drink move's (`balance.json` `heal.amount`, `heal.ticks`), and `items.json`'s `stats.heal` and `stats.heal_ticks` must equal them. This is the rule #603 already applies to `heal`. While every potion is one dose, `refresh_max` always restarts with a fresh dose.
  - **Walk-slow.** It uses the existing `cast_walk_permille` key (500, half of the run speed) instead of a new `move_speed_permille`.
  - **State.** The regen lives in `ActorState::regen`, the never-written `reserved_2`. The State layout, the netcode protocol and every committed checksum of a run without a drink stay the same. Snapshot, restore and the state checksum carry the regen like any other actor field.
  - **Events.** `EV_HEAL` on the commit has value 0, with value2 and detail set to the dose. `EV_REGEN_END` (`done`, `downed`, `replaced`) is not forwarded to the client: the HP bars read `regenHp` and `regenTicks` from the actor snapshot. A KO ends the regen as `downed`.
  - **Timing.** The regen runs on wall-clock ticks: hit-stop does not pause it, as with the statuses.
  - **AC-5's test** is in `regen_test.cpp`, because `downed_test.cpp` is past the 600-line cap.
  - **Feel matrix, client.** The drink's start (clip, cork pop) stays with SPEC-0001's presentation PR #44. A separate gulp cue and a shader rim light are follow-ups. Until then the regen shows as a faint green ring at the feet once a second.
- 2026-12-11: Review follow-ups, still within the design intent:
  - **A larger regen still running.** When the running regen has more HP left than a fresh dose would give, the drink is refused at its commit and the potion stays. Spending a potion for nothing is never right, and the remainder can't be re-timed without storing the dose in state. This case can't happen while every potion is one dose (#603). A second tier would make it reachable.
  - **Bots** drink once and wait for the regen to finish (`bots_raid.cpp` `bot_drink`). Before this they chain-drank and every drink threw away the last.
  - **Which potion a utility press uses.** It drinks from the one potion pool (`drink_potions`: the bag first, then the utility slots), not necessarily the stack in the slot pressed.
  - **The drink's cancel list** in `drink_tonic.json` names every class's attack, skill and dodge. A new player move has to be added to it so that it cancels the drink.
  - **The HUD.** The HP fill eases only while a regen runs; a respawn, a revive or a new hero snaps. A KO or going down mid-drink shows no "potion kept" flash.
