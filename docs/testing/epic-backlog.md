# Riftide epic backlog

12 December 2026 · Local baseline `8d15f1b` · Nine open epics

Fix item ownership and settlement first. They affect the results of later economy and balance tests.
The order below follows the dependencies in the issues. It does not change GitHub priorities.
Each epic heading links to the 11 December issue review. The checklists describe that review date.
This audit compares source files and local changes. The [verification log](github-backlog.md) records local checks. Production approval remains open.

## Decisions that affect several epics

- **Raid size.** [GDD §7.1](../gdd.md) and #25 specify 12–15 players and 12–15 minutes. The repository instructions say 21–30 players and 15–20 minutes. Design must resolve the conflict before a capacity change. Keep current sizes for comparisons.
- **Rescue.** [Open PR #82](https://github.com/nycrew-studios/riftide/pull/82) records the healing stone decision for #71. It proposes class cooperation and bot behavior for #70 and #72. It contains documentation only. The [local controls and tests](rescue-window.md) use the accepted stone rules. Coordinate rally pings with #69.
- **Recovery.** The [settlement bug](https://github.com/nycrew-studios/riftide/issues/80) stands independently of the rejected SPEC-0025 proposal. Changing item ownership through #75 needs a separate decision.

## Phase 1 · Core play and online readiness

### [#23 · Accounts and economy](https://github.com/nycrew-studios/riftide/issues/23#issuecomment-7644919833)

The [two-account Market test](github-backlog.md#two-account-market-test-on-12-december-2026) verified the local lobby transfer for #81.
Repeat the trade on an approved hosted environment. Check two deaths of the same item for #80.
Compare item identity, remaining lives, rarity, perks and passive before and after settlement.

- [Local starter kits](../../web/src/meta/localInventory.ts) grant potions before launch. [Server kits](../../netcode/src/saves.cpp) now supply 2 potions at launch if the player has Charter gear and no potions. The online preview omits the grant. Swordmaster item IDs still differ.
- The local [raid roster](../specs/0030-raid-loadout-metadata.md) now keeps saved attributes and empty bag slots. Compare results from real accounts before release.
- The [#79 comparison](progression-parity.md) exposed a class restriction on universal armor. The local #23 fix preserves weapon restrictions and merchant stock.
- [Ward Shrine XP](../specs/0031-ward-shrine.md) now uses the purchased tier in the local build. The server still returns one protected item.
- [File saves](../../poses/save.json) default to verified. [SQL accounts](../../supabase/migrations/20261209000002_phase1_gdd_v1_1_schema.sql) default to unverified. The client now respects an explicit server denial. Confirm the email linking rule.
- The [merchant comparison](github-backlog.md#merchant-requisitions-for-23-and-32-on-12-december-2026) lists all 9 approved requisitions. Check the Armory Bench discount at tiers 2 and 3.
- [Gate 11](../../web/tests/visual.spec.ts) already captures hub screens. It cannot prove live account isolation. The project owner must supply an approved environment for two-account parity and a row security audit.

### [#24 · Hosting and load](https://github.com/nycrew-studios/riftide/issues/24#issuecomment-7644920217)

This work can proceed alongside #23. [Deployment defaults](../../deploy/docker-compose.yml) disable line-of-sight filtering and leave the alert webhook empty.
Check `netcode/tests/los_culling_test.cpp` and the path from actual raid results to `raid_runs`. Synthetic [load data](../../deploy/load-soak.mjs) cannot prove live telemetry.

The release owner must authorize a target host and deployment. Record HTTPS and WebSocket access, build versions, shutdown notices, drain, scheduled backup restoration and alerts.
Measure 8–10 simultaneous full raids on that host before the closed beta.

### [#25 · Maps and extraction](https://github.com/nycrew-studios/riftide/issues/25#issuecomment-7644920531)

Check [local rosters](local-practice.md) separately from the [server queue definitions](../../poses/net.json).
The [simulation](../../combat_core/src/seams.cpp) uses one first activation tick. Use #74 to compare early and late portals before changing timers.
The [#23 and #25 entry checks](github-backlog.md#high-risk-entry-for-23-and-25-on-12-december-2026) cover Frontier bot eligibility and High-Risk access.
Confirm how the live service grants Verified Raider status before release.

[SPEC-0014](../specs/0014-deploy-veil-and-raid-brief.md) replaces the old 60-second strip with a folding brief.
Check gadget and Safe Pocket guidance, timed body searches and crowded HUD elements with #68. [Touch checks](../../web/tests/hudGeometry.ts) already include the compass.

### [#26 · Combat and balance](https://github.com/nycrew-studios/riftide/issues/26#issuecomment-7644920859)

Use #23 item data and #25 rosters. Audit legacy skill loaders and guard aliases before removal.
[Native tests](../../combat_core/tests/phase1_perks_mythics_lives_test.cpp) now check the Rift Executioner damage threshold and knockout rewards. Replay each launch passive and class kit across native, server and WebAssembly builds.
The local [replay set](../../replays) now includes the Citadel cache.
The [120 scripted duels](equipment-duels.csv) include 3 classes. The first attacker won every equal matchup. Compare movement and skills before tuning.

Check shared loot tags with #76. Measure 1v1 and 3v1 time to defeat, extraction, timeout and class results by bot difficulty.
Use [the #71 rescue results](rescue-window.md) and #72 for rescue coverage. The beta targets still need measurements.

## Phase 2 · Progression

### [#32 · Sanctuary and mastery](https://github.com/nycrew-studios/riftide/issues/32#issuecomment-7644922163)

Requires #23, #25 and #26. Start with the #79 parity audit.

| Question | Evidence | Next check |
| --- | --- | --- |
| Vault capacity | [Data](../../poses/stash.json) has 80, 140 and 220 slots. GDD §6 lists 60, 100, 150 and 220. | Agree on migration rules for occupied slots. |
| Upgrade costs | [Local Vault](../../web/src/meta/rules.ts) costs 600 and 1,800 gold. [Server stations](../../netcode/src/account.cpp) cost 500 and 1,500. | Compare receipts and balances at every tier. |
| Death XP | [Local settlement](../../web/src/meta/localSettlement.ts) and the [simulation](../../combat_core/src/progression.cpp) use one rate table. | Compare final totals after the first-pickup rules match. |

Verify Scout Roost claims across restart. Specify faction contacts, raid quests, access checks and mastery rewards before implementation.
Test that class level alone cannot add combat power or prevent equipment use.

## Phase 3 · Presentation and endgame

### [#27 · Sound and Sanctuary](https://github.com/nycrew-studios/riftide/issues/27#issuecomment-7644921283)

Prioritize #67 and #68 now. [Audio](../../web/src/feedback/audio.ts) already filters occluded sounds.
Compare stereo and muted rescue, danger and extraction cues in crowded fights. Include a human listening check.
After #32, check ambient sound, low-health feedback, Sanctuary sounds, the courtyard dummy, live previews and earnable skins.
[Hero portraits](../../web/src/ui/meta/diveParty.ts) cannot verify 3D previews. Measure frame time and draw calls on target hardware.

### [#33 · Pinnacle encounters](https://github.com/nycrew-studios/riftide/issues/33#issuecomment-7644922426)

Requires phases 1 and 2. [SPEC-0019](../specs/0019-citadel-reliquary.md) gates a bonus chest. It leaves the boss accessible.
Separate the #73 squad objective from tradable keys, the Obsidian Sanctum, boss phases and trophy drops.
[Market search](../../web/src/ui/meta/models/marketModel.ts) matches names. Verify #81 before adding perk and passive filters.
Add passive replays and specify storm rotation, reconnect behavior and the [deploy display](../../web/src/ui/deployVeil.ts).

## Phase 4 · Platform and seasons

### [#28 · Performance and transport](https://github.com/nycrew-studios/riftide/issues/28#issuecomment-7644921751)

Use #24 live measurements to decide transport changes. Compare [simulated network conditions](../../netcode/src/net_sim.cpp) with actual loss and latency.
Profile compression, shader settings and [raid rendering](../../web/tests/raidDensity.visual.ts). Verify Steam packaging and controller support on a Deck.
Defer phone thermal tests and input fairness checks until PC play stabilizes. Browser emulation cannot establish device performance.

### [#34 · Seasons and expansion](https://github.com/nycrew-studios/riftide/issues/34#issuecomment-7644922774)

Requires #32 and #33. Use #78 and #79 evidence before selecting a class or biome.
The account schema stores season and prestige fields and limits classes to three.
Specify voluntary prestige, rollover recovery, ranked eligibility and mixed-access parties. Test account preservation with disposable data.
[Store prices](../../web/src/ui/meta/models/storeModel.ts) remain provisional. Product approval must precede paid access, cosmetics and seasonal packs. Keep prestige and mastery rewards earnable only.
