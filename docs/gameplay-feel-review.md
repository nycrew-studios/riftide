# Gameplay Feel Review: 2026-12-10

**Goal:** find the "players notice it immediately" gaps in how Riftide's interactions *feel*: the moment-to-moment presentation of things the sim already does. Combat tuning (Haran) and the UI overhaul (a separate Open Design task) are out of scope, except where a gap crosses into them.

**Method:**

1. **Code survey** of every interaction, comparing what the sim does (`combat_core`, `poses/*.json`) with what the client presents (`web/src/actors`, `feedback`, `ui`, `main.ts`).
2. **Local playtest** on a fresh build from `origin/main` (`deploy/start-online.sh`, a dive into Citadel Grounds with one bot ally and two rival bots). This was headless, so it covered single-player flows only. The two-player downed/revive flow still needs a human session, using the script in [SPEC-0001 §7](specs/0001-downed-and-revive-feel.md#7-test-plan).
3. **Reference games**: Arc Raiders (downed, revive, healing), Apex Legends (pings, revive readability, finishers), Hunt: Showdown (audible revives), Dark and Darker and Escape from Tarkov (healing commitment, looting), Path of Exile and Diablo IV (top-down heal-over-time, loot readability).

## Headline

**The sim is ahead of the presentation.** Downed, crawl, revive, give up, search-reveal looting, and extraction channels are all implemented with sensible, Arc Raiders-shaped rules. What's missing is everything that tells a player those rules are happening:

- **No animation clips exist** for going down, crawling, reviving, getting up, drinking, searching, channelling, extracting, or executing. They fall back to `Hit_A`, `Stunned`, or `Idle`.
- **16 of the 39 sim events the client receives are ignored**, and about 25 more are never forwarded across the WASM bridge (`wasm/combat_wasm.cpp:108`). The ignored ones include `REVIVE` (start), `SEARCH_OPEN` and `SEARCH_CLOSE`, `SEAM_CHANNEL`, `GADGET`, `ITEM_SHATTER`, and `RAID_END`.
- **Every channel is shown only as a text percentage** ("REVIVING 43%", "TEARING… 60%"). Nothing shows up in the world, and nothing loops in the audio.
- **Many refused inputs are silent.** In the playtest, pressing `1` at full HP did nothing at all, with no sound or message. Cooldown, out-of-mana, and dodge-failed show at most a banner.

The fastest route to the "feels good" bar is therefore one shared **channel and feedback layer**, not ten separate features.

## Prioritised backlog

P0 is "a first-time player notices within one raid". P1 is "noticed by the third raid". P2 is polish and retention.

| # | Pri | Gap (today) | Reference | Proposal | Spec |
|---|---|---|---|---|---|
| 1 | P0 | **Downed and revive have no animations or sound.** The downed hero is a sliding static pose, the reviver plays `Idle`, the success sound reuses `potion_drink.ogg`, and only the downed player hears anything. | Arc Raiders, Apex, Hunt | Fall, crawl, kneel, and get-up clips. A vocal on going down. A revive loop sound other players can hear. A world-space ring visible to everyone. Down-out banners that state the real cause. | [SPEC-0001](specs/0001-downed-and-revive-feel.md) |
| 2 | P0 | **Potions heal 300 HP in one tick**, through two different code paths. The utility-slot path has no animation or sound at all. | Arc Raiders bandages, PoE flasks, Dark and Darker | One drink path: commit to the drink, then heal over time (300 HP over 5 s by default), with a walk-slow while drinking. The potion is kept if the drink is interrupted, and doses don't stack. | [SPEC-0002](specs/0002-heal-over-time-consumables.md) |
| 3 | P0 | **No shared presentation for channels.** Revive, extract, loot search, and drinking each use different text-only UI, and none has a looping sound. | Apex rings, Arc Raiders | A single `ChannelPresenter`: world ring, looping sound with a range, start, loop, and end animation hooks, and an interrupt reason. Revive, extract, search, and drink all use it. | SPEC-0003 (to write) |
| 4 | P0 | **Refusals are silent or text-only**: full-HP potion, cooldown, no mana, dodge failed, item refused (one generic banner). | Every modern ARPG | Every refused input gets a short "nope" sound, a red flash on the slot, and a specific reason. `ITEM_REFUSED` details are mapped to text. | SPEC-0004 (to write) |
| 5 | P0 | **Event plumbing gaps.** 16 received events are unhandled and about 25 are not forwarded. Move-file event markers (`drink_start`, `drink_heal`) never reach the client. The sim's hitstop (`EV_HIT` value2) is ignored in favour of client-side tiers. | (engineering) | Forward the full event set. Add an event → feedback table (sound, VFX, animation, HUD) that a test checks for completeness, so a new sim event can't ship silently. | Folded into SPEC-0003 |
| 6 | P1 | **Pings exist only on the full map** (M plus a click). There are no world-space markers and no contextual ping, and a downed player can't call for help. | Apex ping wheel | Contextual ping (enemy, loot, go here, danger) from the cursor. World markers. "Call for help" while downed. | SPEC-0005 (to write) |
| 7 | P1 | **Low-HP and damage awareness.** There is a vignette, but no heartbeat, no indicator of damage direction, and no cue for an off-screen attacker. | Arc Raiders, Hunt | A heartbeat under 35%, arrows on the screen edge pointing to off-screen attackers, and a low-pass filter when critical. | SPEC-0006 (to write) |
| 8 | P1 | **Looting is silent for others.** There is no search animation and no lid animation, and the reveal sound is the same for every rarity. | Dark and Darker, Diablo loot beams | A kneel-and-rummage animation and lid open. A reveal sting by rarity, plus a colour pulse. Opening a chest is audible within about 15 m so it reads as a tactical sound. | SPEC-0007 (to write) |
| 9 | P1 | **Extraction is weak.** The channel sound is a 0.5 s one-shot, there is no extract-out VFX or animation, and the squad gets no "X extracted" notice. | Arc Raiders, Tarkov | Channel through `ChannelPresenter`. A portal pull-in VFX. A squad toast. A results screen that leads with what you brought out. | SPEC-0003 / 0008 |
| 10 | P1 | **Death is abrupt.** There is no death stinger, slow-motion, or fade, and no recap of what killed you. | Tarkov and Arc Raiders death recap | A death stinger and a 0.6 s slow-motion fade to spectate. A recap card showing the killer, damage taken by source, and what was lost versus kept in the Safe Pocket. | SPEC-0009 (to write) |
| 11 | P2 | **Footsteps use one surface sound and also fire while crawling.** | Hunt, Tarkov | Footsteps by surface from map `zoneType`. Crawling plays a drag loop instead. | (small, with SPEC-0001) |
| 12 | P2 | **No social layer for strangers**, although the sim already allows reviving strangers. | Arc Raiders proximity chat ("don't shoot") | Quick emotes and text barks ("Friendly", "Don't shoot", "Need help") shown above the head and played as a voice line. | SPEC-0010 (to write) |
| 13 | P2 | **Raid start overlaps the HUD.** The First Raid Brief panel sits over the top-centre HUD for about 60 s, and there's no drop-in moment. | Arc Raiders elevator, Tarkov | Move the brief into the loading or deploy screen. Add a short deploy animation and sound. Hand this to the UI task. | UI task |
| 14 | P2 | **Inventory quality of life** (quick-move, compare tooltips, auto-sort): not reviewed in depth here. | Tarkov, Dark and Darker | Audit together with the UI task. | UI task |

### Recommended order

1. **SPEC-0003 (channel presenter) and event plumbing.** These unblock 1, 2, 8, and 9.
2. **SPEC-0001 and SPEC-0002.** These are the two items Pablo flagged. The animation clips for 0001 can run in parallel through the asset pipeline (Cascadeur).
3. **SPEC-0004 (refusals).** Cheap, and every player hits these cases.
4. The P1 specs, in the order 6 → 7 → 10 → 8 → 9.

## Playtest observations (2026-12-10, headless, Citadel Grounds)

- Pressing `1` (HP Pot ×2) at full HP: no sound, no message, and the count didn't change. The sim emits `DROP_FULL_HEALTH` or `ITEM_REFUSED`, and the client shows nothing (backlog #4).
- The First Raid Brief stays over the top-centre HUD during the first minute of the raid (backlog #13).
- The bottom bar's hint ("RMB Move · LMB Attack · A Attack-Move · S Stop · F Chests & Loot") doesn't mention revive. Revive appears only in the brief's `[F] Loot · Rift · Revive` card.
- A floating damage number appeared detached at the left edge of the screen with no visible source. That suggests either an off-screen actor's number is being clamped, or an attacker is hidden by fog of war. Worth checking with backlog #7.
- Limitation: a headless SwiftShader render can't judge animation timing or audio. The two-player downed and revive flow needs a human session.

## Sources

- Arc Raiders downed and revive: [PC Gamer: stop scooting while downed](https://www.pcgamer.com/games/third-person-shooter/please-stop-scooting-around-while-youre-downed-in-arc-raiders-its-making-you-die-faster), [allthings.how: revive rules](https://allthings.how/arc-raiders-revive-rules-allies-enemies-and-when-death-is-permanent), [GamesRadar: reviving enemies](https://www.gamesradar.com/games/third-person-shooter/arc-raiders-revive-enemies-dead-teammates)
- Arc Raiders healing: [allthings.how: healing guide](https://allthings.how/arc-raiders-healing-guide-every-medical-item-and-how-to-use-them), [PC Gamer: how healing works](https://www.pcgamer.com/games/action/im-dying-way-less-in-arc-raiders-now-that-i-know-how-healing-actually-works), [Dexerto: Bandage](https://www.dexerto.com/wikis/arc-raiders/items/quick-use/bandage/)
- Dark and Darker revives: [Gamepressure](https://www.gamepressure.com/newsroom/dark-and-darker-how-to-revive-teammates/z54e75)
