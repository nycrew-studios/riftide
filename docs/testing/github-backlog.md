# Riftide GitHub backlog

12 December 2026 · Main branch at `b56a0e5` · 25 open issues

GitHub retains the issue status and full acceptance criteria.
Check the latest main branch and open pull requests before integration.
Resolve the local SPEC-0019 number conflict with main before publication.

## Milestones on main, 12 December 2026

Publish each major milestone in a separate PR. Verify its changes and GitHub checks before merging it into main.
The table lists local checks for each isolated PR. These checks overlap. Later sections also describe the wider development branch.

| Milestone | Merge | Local checks |
| --- | --- | --- |
| [Merchant unlocks](https://github.com/nycrew-studios/riftide/pull/86) | `5ca6328` | 318 server tests, 744 web tests, 22 visual checks, 4 replays, 1 multiplayer scenario, 1 client trace and 3 purchases |
| [High-Risk squad checks](https://github.com/nycrew-studios/riftide/pull/87) | `8d033f2` | 325 server tests, 61 web tests and 1 multiplayer scenario |
| [Universal armor](https://github.com/nycrew-studios/riftide/pull/88) | `da98659` | 326 server tests, 352 web tests, 4 replays, 1 multiplayer scenario and 1 client trace |
| [Browser WASM build](https://github.com/nycrew-studios/riftide/pull/89) | `b56a0e5` | WASM build, native to WASM comparison, client build and scoped web tests |

The separate development checkout still contains local, unmerged changes.
The local GCC 15 build treated one diagnostic in `ws_transport.cpp` as a warning.
GitHub used the repository compiler settings. Each merge covers part of the backlog. The issues remain open.

## Nine epics

The [epic review](epic-backlog.md) lists evidence and remaining checks for #23 through #28 and #32 through #34.
Resolve the raid size conflict before changing capacity targets.

## Individual issues

| Issue | Area | Local result and remaining work |
| --- | --- | --- |
| [#66](https://github.com/nycrew-studios/riftide/issues/66) | Local bot raids | The selected party size works on all 7 maps. The earlier run passed 711 tests and 21 visual checks. Repeat after integration. |
| [#67](https://github.com/nycrew-studios/riftide/issues/67) | [Urgent audio](../specs/0026-urgent-raid-feedback.md) | Rescue, exit, smoke and flare have distinct sounds. Confirmed finishers have priority over routine swings. Confirm the audience through walls. Compare recordings with listeners. General control warnings need a confirmed target event. |
| [#68](https://github.com/nycrew-studios/riftide/issues/68) | [Crowded fights](../specs/0026-urgent-raid-feedback.md) | Repeated hits share a number for 12 ticks. A chevron indicates a visible finisher. Hidden attackers give no impact bearing. Crowded labels retain callsigns and distress. Melee warnings remain visible during Nova. |
| [#69](https://github.com/nycrew-studios/riftide/issues/69) | [Squad signals](../specs/0027-squad-signals.md) | The Help button and G send a position ping. The 4 s delay survives marker removal. Hold F to give up. Review signal types, mute, acknowledgement, cooldowns and readiness before protocol changes. |
| [#70](https://github.com/nycrew-studios/riftide/issues/70) | Class cooperation | The [class review](class-cooperation.md) covers 14 criteria from [SPEC-0022](../specs/0022-class-cooperation-openings.md). 17 settings tests, 18 gameplay scenarios and 5 replays cover class balance, mark events, sight, pursuit and rescue. Protocol 41 delivers filtered Ranger marks and Judgement timing. The target sees “Marked” while the Ranger has sight. The Nova boundary starts at cast time. The Ranger glyph, Swordmaster ring, spectator support and [human trials](class-cooperation.md#ac-13-human-3v3-trial) remain open. |
| [#71](https://github.com/nycrew-studios/riftide/issues/71) | [Rescue measurements](rescue-window.md) | Four clients agreed on 180 ticks with a stone and 300 without one. The stranger revive requires a stone. Review the measured 16.54% rich chest drop rate. Repeat the original encounters and complete the listening test. Track bot rescues under #72. |
| [#72](https://github.com/nycrew-studios/riftide/issues/72) | [Practice allies](practice-allies.md) | 32 isolated tests and 7 replays passed. The prototype stays off in ordinary raids. Resolve map access, rally, activation and the 4-raid playtest. |
| [#73](https://github.com/nycrew-studios/riftide/issues/73) | Sunken Bell | The team merged the draft in [PR 85](https://github.com/nycrew-studios/riftide/pull/85). Resolve D-10 and accept the spec before implementation. The [playtest record](sunken-bell/README.md) covers all 5 runs. Keep the Citadel Reliquary separate. |
| [#74](https://github.com/nycrew-studios/riftide/issues/74) | [Portal discovery](../specs/0028-portal-discovery.md) | The charge label uses the active timer. Approve the comparison before changing timers or conducting the contested exit trial. |
| [#75](https://github.com/nycrew-studios/riftide/issues/75) | Recovered equipment | The team rejected the proposed return rule. Keep current ownership until design approves a replacement. See #80 for the independent durability fix. |
| [#76](https://github.com/nycrew-studios/riftide/issues/76) | Settlement values | The HUD separates the pack from equipped items. Local settlement uses the final simulation inventory. The online report uses the live lobby result when available. |
| [#77](https://github.com/nycrew-studios/riftide/issues/77) | [Squad retry](../specs/0029-squad-retry.md) | Confirm contribution fields and party retention before implementation. Use the approved flow for #78. |
| [#78](https://github.com/nycrew-studios/riftide/issues/78) | [Repeat raid study](party-retry/README.md) | The plan and empty recording sheets cover 8 trios. The study requires 24 participants. No participant results exist here. |
| [#79](https://github.com/nycrew-studios/riftide/issues/79) | [Progression](progression-parity.md) | 120 scripted duels completed. Ward recovery differs at tiers 2 and 3. The expansion recommendation still requires #78 player evidence. |
| [#80](https://github.com/nycrew-studios/riftide/issues/80) | Durability | The server preserves the life lost by the second wearer. New raid logs record the simulation's scrap payout after equipment changes. |
| [#81](https://github.com/nycrew-studios/riftide/issues/81) | Market mailbox | New listings preserve the item data through delivery. Local cancellations retain perks and the Mythic passive. The online client reads native mail. The server suite includes 6 new regression cases. Old records cannot restore data they never stored. |

## Verification

### Merchant requisitions for #23 and #32 on 12 December 2026

[SPEC-0033](../specs/0033-merchant-requisitions.md) covers the [catalog](../../poses/merchants.json) and [class screen](../../web/src/ui/meta/models/classModel.ts).
The original [server](../../netcode/src/account_trade.cpp) checked loyalty for all weapons. The [client](../../web/src/meta/rules.ts) could use an inactive hero's level.
Both now require the matching hero. Only the listed requisitions use class mastery in place of loyalty.

| Class | Level 5 · 240 Gold | Level 10 · 450 Gold | Level 15 · 600 Gold |
| --- | --- | --- | --- |
| Swordmaster | `charter_forged_sword` | `foundry_arming_sword` | `deepwarden_longsword` |
| Ranger | `charter_longbow` | `verdant_warbow` | `deepwarden_warbow` |
| Mage | `charter_staff` | `amethyst_rod` | `deepwarden_staff` |

The original level 15 Ranger and Mage entries had zero value. The Swordmaster entries at levels 5 and 15 had the wrong rarity.
The approved replacements use existing [item values](../../poses/items.json) and [price overrides](../../poses/balance.json).
Only the 3 specified Rare weapons bypass the normal tier limit. The original merchants accept them for resale.
Prices above apply at Armory Bench tier 1. The client discounts higher tiers, but the server still charges the base price.

The local purchase checks compared levels 4 and 5, 9 and 10, and 14 and 15 for all 3 heroes.
The development build passed 371 server tests, 20 replay comparisons, 17 client traces and 9 multiplayer scenarios.
The combined web run passed 1,070 tests. The later catalog and profile checks passed 834 overlapping tests.

[PR 86](https://github.com/nycrew-studios/riftide/pull/86) merged the merchant milestone into main at `5ca6328` on 12 December 2026.
GitHub passed the server and integration jobs. The local branch passed 22 visual checks, the corrected client trace and the multiplayer rescue check.
Its base is `ccbf8ed`. That version has fewer scenarios.
The isolated build passed 318 server tests, 744 web tests and 4 replay comparisons.
GCC 15 reported a warning in the unchanged WebSocket transport. The local compiler allowed this warning only for that file.
The corrected drink test checks the potion bar when the completed revive bar remains visible.
The visual check retains the original contrast threshold of 4.5. The raid brief uses darker text.
The browser checks used a level 15 save with 2,870 XP and 1,000 Gold.
Each hero bought the named Rare item and retained 400 Gold.

### High-Risk entry for #23 and #25 on 12 December 2026

The lobby previously read the map policy without checking the account flag.
The [lobby](../../netcode/src/lobby.cpp) checks each member against the leader's map when a player selects Ready.
A refused change leaves the previous queue intact. If a new leader restores an inaccessible map, the squad loses its ready state.
The [raid starter](../../netcode/src/raid_starter.cpp) checks every human before it takes any gear.
The server also forwards the existing check for shattered items through the save wrapper.

All 10 focused tests passed. They cover the 3 restricted presets and the default floor.
The combined run passed 367 server tests, 102 web tests and 8 multiplayer scenarios.
The multiplayer run used temporary accounts on local servers.
The [account tests](../../netcode/tests/lobby_account_test.cpp) use file saves with both flag values.
The [queue tests](../../netcode/tests/queues_test.cpp) cover promotion and bot eligibility.
The [starter tests](../../netcode/tests/raid_starter_test.cpp) check that a refusal leaves the first player's save revision unchanged.
The server reads the saved flag. These tests do not establish how a live account earns it.

### Universal armor and account access for #23 on 12 December 2026

The [#79 audit](progression-parity.md) identified a Ranger who could not wear a Swordmaster head item.
All 80 armor definitions specify universal access under [GDD §4.1](../gdd.md).
The simulation and account server now use the [same rule](../../combat_core/include/combat/item_access.h).
The original class still determines merchant stock. Weapon restrictions remain in effect.

All 3 [class tests](../../web/tests/wasm.spec.ts) failed before the fix and passed after it.
Each hero starts with 4 armor pieces from another class and changes all 4 during the raid.
The [Ranger test](../../netcode/tests/epic9_account_roster_test.cpp) checks item IDs from purchase through reload, escrow and raid entry.
The version 1 save test now checks that Ana keeps her leather cap equipped and her empty stash slot stays empty.
All 360 server tests and 605 web tests passed. All 20 replays matched native and WASM checksums.
The armor build passed 17 client traces and 8 multiplayer scenarios. The separate access correction required only web checks.

The [online account test](../../web/tests/epic5_meta.spec.ts) reproduced an incorrect access decision after sign-in.
The client now respects an explicit server denial of Verified Raider access. Guests remain restricted even if the server sends 1.
The client retains the previous local fallback when the server omits the field.
File saves and SQL accounts still use different defaults. The account screens also need a decision on what email linking grants.

### Local item identity across two raids on 12 December 2026

For #23, the [simulation](../../combat_core/include/combat/raid.h) reserves the high bit of an item ID for temporary raid loot.
The local client previously retained this ID when the player equipped loot before extraction.
The [settlement code](../../web/src/meta/localSettlement.ts) now assigns a local account ID to this equipment.
The [save loader](../../web/src/meta/localSave.ts) repairs existing temporary IDs in memory. The next ordinary save persists the repair.

The [regression tests](../../web/tests/localSaveRecovery.spec.ts) check repeated extraction, a stale counter and a counter at the account limit.
They also check that two heroes can retain distinct items from the same chest in different raids.

An isolated WASM experiment used the Citadel Grounds extraction fixture and seed 1337 for both raids.
The player took `wardens_sabatons` from Grand Hall chest 0, equipped them and extracted through a portal.
The chest issued ID 2147483649 in both raids. The original boots had ID 1001 after saving, reloading and entering the second raid.
The combined check passed 252 tests across 19 suites. The two-raid experiment ran separately.

### Healing stone supply on 12 December 2026

The [native sample](rescue-window.md#stone-availability-before-looting) covered 4,096 seeds on each of 7 maps.
At local seed 1337, four maps had no stones in chests. The Drowned Parish was one of them.
The Citadel search and rescue case used the same stone after an interruption. The retry consumed it.
The combined checks passed 158 tests and 17 browser traces. The local seed and loot weights remain unchanged.

### Rescue during extraction on 12 December 2026

For #67, the [browser scenario](../../web/tests/feel/rescueExitScene.ts) puts a downed player at a charged portal in Sunken Vault.
The player starts the exit. A squadmate starts a revive 10 ticks later. The patient moves after both first pulses.
The previous build missed the exit pulse and cancellation. The client now keeps one timer for each action.

| Simulation tick | Sound that the mixer played |
| --- | --- |
| 3671 | Exit start |
| 3681 | Revive start |
| 3731 | Exit progress |
| 3741 | Revive progress |
| 3746 | Exit cancellation |

The [unit tests](../../web/tests/audio.spec.ts) also start both actions on the same tick in both orders.
Cancelling a revive leaves the next exit pulse intact. This trace verifies playback events. It cannot measure whether listeners distinguish both sounds.
The combined checks passed 904 web tests, 17 client traces and 79 visual checks.
The screenshot review covered 1920×1080, 1280×720 and 844×390 touch.

### Help during a disconnect on 12 December 2026

For #69, the [client test](../../web/tests/online_client_session.spec.ts) reproduced a false submission while the raid socket was closing.
The client now requires an open socket before it submits a position. A failed request leaves the Help timer available.
The [server test](../../netcode/tests/team_ping_test.cpp) disconnects one of two allies. The connected ally receives both positions.
The returning ally receives only the new position. The rival receives neither position.
All 359 server tests, 107 web tests and 7 local multiplayer scenarios passed.
The browser scenarios cover keyboard and touch Help. The disconnect checks use a simulated socket and a native session test.

### Gear changes and interrupted rescue on 12 December 2026

For #80, the server records the simulation's scrap payout when a player dies. Zero is a valid payout.
The recovered item carries the remaining lives. The starting kit limits the maximum recovery for that item.
The simulation awards one quarter of a positive item value, with a minimum of 1 gold.
Older logs omit the payout. They retain the previous estimate of half the item value from the starting equipment.
The server rejects invalid payout values. It keeps the payout field out of the client result.

For #67, a player can leave through a portal during a rescue. The simulation can remove the patient before the rescue ends.
The [audio regression](../../web/tests/audio.spec.ts) reproduced the missing cancellation cue.
The rescuer accepts a missing patient only for `REVIVE_GONE`. The actor and tick checks still apply.

For #81, the [purchase test](../../netcode/tests/market_test.cpp) follows item 4243 from a listing to the buyer's next raid.
The buyer retained 2 of 4 lives, all 3 perks and active Phantom Step. Both market marks cleared.
The combined run passed 358 server tests, 167 web tests and 7 multiplayer scenarios.
The multiplayer scenarios used temporary local accounts. The audio test checked the cue event. Human listening remains open.

### Rescue actions and practice allies on 12 December 2026

For #71, the client checks the same simulation rules as the action handler for each target.
The [browser check](../../web/tests/downed.visual.ts) presses F during a move and again after recovery.
The prompt disappears while busy. The game sends no refused revive. The next hold starts the channel.
An existing finisher still permits a competing rescue. The stone and timer rules stay unchanged.

For #72, the [practice tests](practice-allies.md) now cover a chest outside sight after a rescue.
Both new cases failed against the previous WASM build and passed against the current build.
The native suite passed 355 tests. All 13 standard replays and 7 practice replays matched WASM.
The combined run passed 1,038 web tests in 62 files. The expanded bot file then passed all 14 tests.
All 13 client traces, 7 multiplayer scenarios and 76 visual tests passed.
The review covered 188 screenshots. Some manual captures showed the Citadel floor before its textures loaded.
The 6 rescue and finisher checks and the Bell Cache trace passed again after waiting for the assets.
The new captures show the stone floor at all 3 sizes.

### Crowded doorway follow-up on 12 December 2026

For #68, the pale Citadel floor exposed a gap in the previous test.
At 844×390, the boss bar and the compass left too little room above the damage stack.
The critical hit returned to its original position over the player.
The [layout helper](../../web/src/ui/raidLabels.ts) now tries a gap beside the stack before returning to the original position.
It uses only visible obstacles and limits the shift to one number width.
The [doorway test](../../web/tests/raidDensity.visual.ts) now checks the centre of the fight and collisions between numbers.
All 6 doorway cases passed. The review covered the doorway and windup on both floors at all 3 sizes.
The mobile capture shows the yellow 44 beside the red 41. The downed label and the fighters remain visible.
The impact plan selected 720 tests in 34 files and 13 client traces. All passed.
The other 69 visual cases included a new mobile settlement check that expected a later panel revision.
The first run passed 68 of those 69 cases. A fresh build passed all 3 settlement cases.

### Two deaths and a recovered item on 12 December 2026

The [recovery test](../../netcode/tests/durability_test.cpp) follows one item through two bodies for #80.
It uses the roster, the simulation and the raid log. Removing each wearer triggers the death outcome.
Ana starts with 3 lives on the item. Bea equips it with 2. Cy equips it with 1 and extracts through a portal.
The save and the next raid's escrow both retain the same item identifier and 1 of 3 lives.
The first fixture put armour in the Safe Pocket. The simulation rejected the loadout.
With an empty starting pocket, the full server run passed 355 native tests and 88 web tests.
The 7 multiplayer checks passed against temporary local servers. They test client integration separately from this native case.
The separate squad recovery file from the issue remains absent here.

### Visibility, squad Help and mobile panels on 12 December 2026

For #67 and #68, torch fog keeps muffled footsteps without drawing a ring at the source.
Attack shapes and markers stop when the rival leaves sight. The silhouette can finish fading.
Rival gadgets use the same visibility check for sound and graphics.
The [smoke test](../../web/tests/combatSfx.spec.ts) checks the cloud edge, range, another cloud and a wall.
The test uses simulated sight responses. A live two-team listening check remains open.

The local mixer check produced 12 stereo samples at 48 kHz in `build/qa/listen67/blind.wav`.
Each sample lasts 1 s. Compare the event, direction and distance with `key.csv` after listening.
All 6 spatial samples had more energy on the correct side. All 5 private samples had equal channel levels.
The muted sample was silent. A simulated wall reduced the rescue start by 6.4 dB at 4 m.
These results describe the isolated browser mixer. They exclude combat noise and team delivery.

For #69, [two browser tests](../../web/tests/feel/helpScene.ts) check WASD and click controls.
G creates no marker or Help banner while alone or spectating. Adding a living ally enables Help.
Holding F still gives up. The tests leave the Help delay unused before entering spectator mode.

The Store anchors notices to the full footer and clears them when the selection changes.
The Market now scrolls the details inside a fixed paper panel. The same change applies to Settings.
At 844×390, short touch swipes reached the last row after 166 px of scrolling.
At 1280×720 and 1920×1080 the complete listing fit without scrolling.

The scoped build passed. The run passed 873 tests in 45 files and 13 browser traces.
The combined visual run passed 71 of 75 checks. All 4 remaining checks passed on separate reruns.
The 3 settlement tests now resume rendering before opening the Vault.
The Market check allows 1 CSS pixel for fractional row edges and rejects horizontal overflow.
The review covered 181 screenshots, including the crowded doorway on both floors and the final Market row.
The [doorway follow-up](#crowded-doorway-follow-up-on-12-december-2026) addresses the mobile damage overlap from this review.

### Combat visibility and sound on 12 December 2026

The [Ranger trace](../../web/tests/feel/client_trace.feel.ts) compares two shots for #68.
Both shots launched on tick 10 and hit on tick 13. Both showed 29 damage, hit-stop and impact sparks.
Only the visible shooter caused a camera kick. The other shooter moved behind a Citadel pillar after release.
The client checks sight after the frame's fog update. An actor can remain in memory after sight loss.
A hidden hit source produces sparks around the victim and no horizontal motion for new or merged numbers.
The [contact tests](../../web/tests/hollow.spec.ts) check opposite attack directions, missing actors and sight recovery.
The simulation identifies the blocker in `actor` for blocks and guard breaks. The client now places feedback on that player.
The [channel tests](../../web/tests/downedPresentation.spec.ts) verify that hidden rings retain progress and interrupted rings expire.

For #67, the [mixer test](../../web/tests/combatSfx.spec.ts) plays three sounds 10 ms apart.
A confirmed finisher replaces a routine swing. It lowers the combat volume and the next swing cannot replace it.
The test checks mixer commands. Listener recognition and sound through walls still need review.

The final selection passed 871 tests in 45 files. All 11 client traces passed.
The combat build passed 68 visual checks. The review included both doorway scenes and the muted finisher at all 3 sizes.
The expanded suite passed 70 of 72 checks before the wardrobe test waited for startup.
The repeat passed all 4 wardrobe scenarios, including desktop keyboard navigation, touch and the fallback portrait.
The wardrobe gradients use shared color definitions. The mask uses the existing black mask token.
The 844×390 empty Store capture shows a notification partly outside the left edge. Check the notification after its entrance animation.

### Two-account Market test on 12 December 2026

The [browser trade](../../web/tests/feel/multiplayer_market.feel.ts) covers #23 and #81 with a temporary native lobby and separate browser sessions.
The first run exposed a lockout. The inactive Supabase panel replaced the verified seller's status with guest status.
Local connections now keep the server's verification flag. An unverified account still saw the Market lock.
A new connection starts without the previous player's save or mail. A silent reconnect during a raid keeps the current state.
The client requests the latest Market view after each trade. It hides offline listings while it waits.

The seller listed one extracted item for 200 gold. The buyer paid 200 gold and received the item through the mailbox.
The item kept UID 4243, rarity 5, perks, passive and 2 of 3 lives. The buyer could not list it again.
The seller had 1,000 gold before the claim and 1,170 afterwards. The Trade Post withheld 30 gold.
The combined run passed 915 tests in 52 files and 10 browser traces.
The Market scenario and all 6 raid scenarios passed with headless Chrome and temporary Linux servers.
All 68 visual checks passed. The review covered 163 screenshots, including the Market at all 3 sizes.
Later checks confirmed full opacity at all 3 sizes. The mobile scroll check above found a separate paper background defect.
This test used local file accounts. Hosted account isolation, database access policies and production identity checks remain open.

### Market delivery on 12 December 2026

For #81, the [Market tests](../../web/tests/epic5_meta.spec.ts) exercise a local Mythic cancellation across restarts.
The Vault received the original rarity, perks, passive and remaining lives. A second claim failed.
The online adapter reads `mail` from the server and still accepts older `mailbox` entries.
The test used sample server messages for purchases, cancellations, gold and listing times. It did not connect to a live Market.
The server sends a short item description before the claim. The save contains the full item after the claim.
The final Market run passed 241 tests in 19 files.

### Squad signals and class scenarios on 12 December 2026

The #70 [Judgement delivery](class-cooperation.md#judgement-delivery) run passed 354 server tests and 544 web tests.
The session test moved smoke between the caster and the ally. Only the viewer with sight received the timing.
A follow-up check hides a signal that arrives before the local hit tick.
The updated run passed 540 web tests, 10 client traces and 6 multiplayer scenarios. All 20 native and browser replays matched.

The #70 [control timing query](class-cooperation.md#control-timing) passed 17 native reaction tests, 350 server tests and 20 replay comparisons.
All 10 browser traces and 5 multiplayer scenarios passed. The first web run used a stale projectile coverage check.
The repeat used the concurrent projectile declaration and coverage update. All 539 selected tests passed.
The timer includes invulnerable recovery. The Swordmaster ring remains pending.

The #70 Nova change passed 935 selected tests and 10 client traces. All 20 native and WASM replays matched.
The client checked the first cast tick, sight loss behind a pillar, recovery, hazard spawn and burst for allies and rivals.
The warning uses a teal rim for the viewer's team and orange for rivals. It has a dark edge on pale stone.
The simulation supplies the radius. All 58 visual checks passed. The review covered 150 screenshots, including 6 first-frame Nova captures.
A later build included concurrent changes to projectile audio and paused input. The 3 class signal traces passed again on that build.

The #70 target status passed 789 web checks. The first visual run found an overlap at 844×390.
The touch layout now places the brief below the actual height of the player frame.
The layout change passed 667 web checks, 8 browser traces and 52 visual checks.
The review covered 144 screenshots. The 844×390 view now separates the status from the raid brief. The updated minimap test reads the SVG and markers together.
The test change passed 128 checks. These selections overlap. All 5 multiplayer scenarios passed on the corrected build.
The 4-player test checked the anonymous target label, its absence for the other 3 players and its removal at expiry.
The offline trace checked loss and recovery of sight without a timer reset.
The [trial sheets](class-cooperation.md#recording-sheets) contain no participant data.

The #69 input correction passed 679 web tests. Releasing G leaves a Space or Enter hold active.
The 45 visual checks included G during an F hold. Review of 135 screenshots found a Rift label over the Downed heading at 844×390.
The new overlap check reproduced it. A fresh build with the concurrent compass change passed the check at all 3 sizes.
The team should repeat the complete visual run after integration.

All 5 multiplayer scenarios passed across 2 runs. The first touch comparison used incompatible map sizes.
The corrected check compares markers in desktop units. It preserves the 0.5-unit tolerance.
The second run verified keyboard and touch Help. A muted ally saw the banner, ping, rescue ring and recovery text in both raids.
The updated test harness passed 128 checks. The human listening trial for #67 remains open.

The #70 visibility update passed 350 server tests, 514 web tests and 7 browser traces. All 20 replay checksums matched.
The multiplayer test checked the Ranger, 2 allies and 1 rival. Only the Ranger and allies received the target slot and expiry.
The rival received an anonymous flag. All 4 clients cleared the signal at expiry.
The native session test checked sight loss, recovery and Solo isolation. The target label now uses the anonymous flag. The ally glyph remains open.

The #70 mark event update passed 344 server tests, 514 web tests, 7 browser traces and 4 multiplayer checks.
A separate native test checked the event order and all 4 end reasons. The 20 native and WASM replays matched.
The client suppresses both raw mark events online. Protocol 40 adds the filtered signal route.

The #70 balance update preserved all 20 replay hashes and end ticks. All 342 server tests and 7 browser traces passed.
The first web run found a stale test registry in the test copy. The current registry selected 510 tests. All passed.
The first multiplayer run used an old entry page. The verified client build passed all 4 multiplayer checks against the new server.

The #70 replay and sight update passed 342 server tests, 478 web tests, 7 client traces and 4 multiplayer checks.
All 20 native and WASM replays matched. The server test covered a hidden mark reference and a friendly flare.
The multiplayer checks covered settlement, the Bell Cache and both rescues. They do not establish online mark delivery.

- #69 passed 342 server tests, 699 web tests, 7 client traces, 39 visual checks and 4 multiplayer checks.
  The Help delay survived 16 newer markers in the unit test. The host accepted simultaneous signals from 2 teammates.
  Both allies received the map and Help markers. The rival received neither. The 2 rescues took 300 and 180 ticks.
  Headless Chrome used local WSL test servers with ports between 40000 and 46499.
- #70 passed 122 tests across 11 files. This includes the 7 new scenarios and the extraction sound coverage check.
  The coverage check follows the success sound into the settlement helper. It does not count a death as an extraction.
  See the [class review](class-cooperation.md) for the results and pending work.

### Earlier checks

The server run for #80 and #81 passed 328 CTest cases and 58 selected web tests.
The isolated GCC 15 build treated the existing transport warning as a warning.
The project compiler settings did not change.

The combined web run passed 678 tests in 40 files.
The first browser run passed 2 client traces and 22 visual checks.
The empty pack example showed 0 g in the pack and 500 g in the equipped kit.
The Help shortcut yields to existing bindings. The button remains available to a downed player with a living teammate.
The final browser run repeated both traces and 5 affected visual checks. All passed.
The two-player Bell Cache test passed in WSL.
The four-player test timed out during startup and movement with software rendering.
Headless Chrome on the Windows GPU passed the same assertions against the WSL lobby in 35.3 s.
Both teammates saw the Help marker. The rival saw none. The Help button disappeared after revival.

The next run tested a map ping and an immediate Help button press in the same browser task.
The sender saw a refusal. After 400 ms, the sender pressed G.
Both teammates received the two distinct positions within 0.5 minimap units. The rival saw neither marker.
The four-client scenario passed in 35.1 s. The two-client Citadel scenario passed in 28.6 s.
All 45 selected tests for the multiplayer harness passed. The original host interval remains 250 ms.

### Rescue and exit audio

The audio pass checked 652 tests in 36 files. The additional trace check passed 45 tests in 5 files.
These runs overlap. The 3 browser traces cover the Bell Cache, rescue and an interrupted exit with a retry.
The mixer accepted all 6 rescue cues and all 9 exit cues with priority.
All 24 visual checks passed across the 3 project viewports.
The tests separate the beats in real time because the mixer suppresses rapid repeats.
The traces verify playback requests and voice allocation. They cannot verify how listeners perceive distance or direction.

### Gadget sounds and visible finishers

The combined run passed 656 tests in 36 files. The browser passed 4 client scenarios and 27 visual checks.
The gadget scenario split two starter stacks in the Vault. It equipped one flare and one smoke vial.
The trace confirmed both sounds at the landing points and no sound for a refused throw.
The muted finisher scenario checked the warning and its cancellation at all 3 sizes.
Unit tests covered loss of sight and a change of camera target.
The compact downed label now fits beside Help and Give up at 1280×720 and 844×390.
The follow-up HUD run passed 595 tests and 5 affected browser checks.
The simulation identifies both participants in a finisher. Ordinary move starts do not identify a future victim.

### Crowded doorways

The [doorway scenarios](../../web/tests/raidDensity.visual.ts) read the authored entrances in Citadel Grounds and the Drowned Parish.
They place the hero, two allies and a rival at each entrance. A real hit downs one ally.
Each test checks the distress label, a second name, compact titles and separation from damage at the first impact.
The layout uses the visible actors and current camera. It retains the full name and class in the accessible label.
It does not change gear models, combat timing or sight.

The scoped run passed 634 tests and 4 client scenarios.
All 33 visual checks passed. The 6 doorway scenarios also passed both repeat runs.
The separate 600-frame loot panel workload measured 8.3 ms at the 95th percentile on an RTX 3090.
That measurement does not establish a frame budget for the doorway fight.

### Attack warnings during Nova

The rival starts a light attack during the Mage's Nova. Each capture shows the last tick before contact.
The simulation supplies the arc. The renderer draws the dark and light bands inside that arc after transparent effects.
Solid models still hide the parts behind them. The healing number moves above the Mage.
The 6 captures cover both entrances at 1920×1080, 1280×720 and 844×390.
The scoped run passed 637 tests, 4 client scenarios and 33 visual checks.
Gate 12 now samples held movement after the simulation advances. Two display frames can finish before one simulation tick.

### Local settlement

The [inventory bridge](../../wasm/combat_wasm.cpp) uses `World::raid_result` after the raid ends.
The client clears empty equipment slots on extraction. On death, it retains the previous loadout for the loss report.
The [WASM tests](../../web/tests/wasm.spec.ts) use two Sunken Vault exits with test limits of 0 s and 120 s.
Both remove the Bell sigil and retain the stack of 2 potions in slot 2.
Only the qualifying exit keeps the extraction mark. Production time limits stay unchanged.
The combined run passed 755 tests in 49 files. Native and WASM checksums matched on all 5 replays.
The rebuilt client passed 33 visual checks and 4 client scenarios.

### Live lobby returns

The [raid log](../../netcode/src/raid_log_file.cpp) includes the original slots and item metadata.
The [raid starter](../../netcode/src/raid_starter.cpp) forwards that list to the connected player.
The [login summary](../../netcode/src/saves_settle.cpp) reports storage destinations instead. It cannot identify the original slots.

The [report reader](../../web/src/meta/onlineReturns.ts) accepts a complete live list for the local actor, including an empty list.
It counts equipped items separately and uses the extraction flag for the market label.
An early result survives spectating. A late result replaces the item fields without repeating settlement.
The account rules and server protocol stay unchanged.

The [economy tests](../../web/tests/epic9_economy_roster.spec.ts) cover both message orders with fixtures, invalid slots, death and timeout.
The scoped run passed 649 tests in 34 files, 4 client scenarios and 33 visual checks.

### Shared exit and starter equipment

The [two-player test](../../web/tests/feel/multiplayer.feel.ts) delays incoming WebSocket frames on separate connections.
Alpha receives the lobby result first. Bravo receives the simulation outcome first.
Both players use the same exit in a temporary Sunken Vault fixture.
The test compares the equipped and pack values before and after extraction. Bravo's displayed XP stays the same after the late report.
The [login tests](../../netcode/tests/lobby_test.cpp) verify that the server sends a saved result once after a restart.
That summary still lists storage destinations. The subsequent account save contains the item attributes.

For #23, the server supplies 2 potions when a Charter weapon or body item enters a raid without potions.
The grant uses the first available belt slot. Existing potions and full belts stay intact.
The preview excludes the grant. A failed launch returns the original kit.
The online test verified the 2 potions on Alpha's belt. It used the standard Charter request before queueing.

For #26, the [Rift Executioner test](../../combat_core/tests/phase1_perks_mythics_lives_test.cpp) measured 36, 45 and 45 damage at 401, 400 and 399 HP out of 1,000.
Only a knockout restored 15 stamina and reduced cooldowns by 90 ticks. Cooldowns stopped at zero.

The combined run passed 330 server tests, 351 web tests, 5 deterministic replays, 4 client scenarios and 3 multiplayer scenarios.
The separate native Rift Executioner test also passed.

### Saved equipment at raid entry

[SPEC-0030](../specs/0030-raid-loadout-metadata.md) covers shared work for #23, #26, #79, #80 and #81.
The server now checks item attributes before it moves the kit into escrow. A failed launch returns the kit.
The roster and replay keep the same item IDs, slots, rarity, perks, passives, lives and extraction flags.
The reconnect test kept the Safe Pocket empty and the spare weapon in slot 1.

The [single attack comparison](progression-parity.md) measured 65 damage and 935 remaining HP on the defender.
The host, native replay and WebAssembly agreed on combat and raid checksums at tick 300.
The replay must specify the same XP setting as the server.

The local run passed 335 server tests, 2 native recording tests, 6 replay comparisons and 4 browser client scenarios.
The isolated client initially lacked the pending XP display. The delayed settlement test passed after a rebuild with current sources.
The current client passed 384 tests in 38 files.
All 3 multiplayer scenarios passed with that client. They covered delayed settlement, the Citadel Bell Cache and squad rescue.

### Progression audit for #79

The [audit](progression-parity.md) includes [120 complete duels](equipment-duels.csv), 11 Vault cases, 6 local Ward cases and the server Ward comparison.
The combined run passed 336 server tests, 401 web tests, 6 replay comparisons, 4 browser client scenarios and 3 multiplayer scenarios.
The separate native duel test passed. The tests measure current behavior. No player trial or live database migration took place.

### Ward Shrine XP for #23

The [local XP repair](../specs/0031-ward-shrine.md) applies the purchased tier to death XP. Extraction awards remain unchanged.
The server, replay and client now read the same rate table. Reconnects keep the original tier.
The native progression tests used a real chest and portal because this checkout lacks `raid_die.json` and `raid_extract.json`.
Two recording tests and three progression tests passed. The combined checks passed 340 server tests, 801 web tests and 6 replay comparisons.
The browser checks passed 5 client traces, 3 multiplayer scenarios and 36 visual tests.
The Sanctuary preview showed the current and next XP rates at 1920×1080, 1280×720 and 844×390.

Only the first bag slot protects items in the simulation. The key and existing equipment decisions remain open.
[The local XP draft](../specs/0032-raid-xp-ledger.md) covers first-pickup rewards and the effect of counting XP on extraction marks.

## Integration checks

1. Compare local changes with main at `ccbf8ed` or later. Preserve the team's changes to skills and visibility.
2. Compare the saved kit from a live account with the local [SPEC-0030](../specs/0030-raid-loadout-metadata.md) results.
3. Verify the named squad recovery test from #80 when its separate worktree reaches main.
4. Review acknowledgement and typed squad signals with the multiplayer lead. The relay sends ordinary positions only.
