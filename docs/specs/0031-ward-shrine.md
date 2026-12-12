# SPEC-0031 — Apply Ward Shrine upgrades in raids

| Field | Value |
|---|---|
| Status | XP implemented locally. Inventory rules under review. |
| Owner | Gameplay and persistence leads |
| Reviewers | Simulation, client and raid server maintainers |
| Created | 2026-12-12 |
| GDD sections | [§§4, 6.1 and 6.2](../gdd.md) |
| Tracking | [#23](https://github.com/nycrew-studios/riftide/issues/23) |

## 1. Problem

The account charges for a Ward Shrine upgrade. Before the repair, the raid returned one protected item and 50% of earned XP at every tier.
The [#79 audit](../testing/progression-parity.md) reproduced this difference at all 3 tiers.

## 2. References

- [Account operations](../../netcode/src/account.cpp) store the purchased tier and slot count.
- [SPEC-0030](0030-raid-loadout-metadata.md) preserves item positions through launch, reconnect and replay.
- [Local inventory](../../web/src/meta/localInventory.ts) already reserves 1 to 3 slots.
- [Raid death](../../combat_core/src/raid.cpp) treats slot 0 as the only protected slot.
- [Progression](../../combat_core/src/progression.cpp) uses the saved rate for each player. Old scripts use the original shared rate.
- [Server settlement](../../netcode/src/saves_settle.cpp) recognizes slot 0 only.

## 3. Player-facing behaviour

Apply the purchased tier when the raid starts. Show the protected slots to their owner.
The player can move eligible items into these slots. Keep automatic loot, sorting and stack splits out of reserved empty slots.
Downing and revival do not settle the raid. On death, return each protected item once and remove its extraction flag.
Leave unprotected items on the body under the existing rules. Keep extraction rewards unchanged.

## 4. Rules and tunables

| Account tier | Protected bag indices | Death XP per 1,000 earned |
|---|---|---:|
| 1 | 0 | 400 |
| 2 | 0, 1 | 480 |
| 3 | 0, 1, 2 | 550 |

Use integer division and round down once. Use the existing extraction formula.
Read the 3 rates from `ward_death_permille` in `poses/progression.json`. Each entry is an integer from 0 to 1,000.
Use the existing rate for recordings without a Ward tier. Apply the purchased rate to all existing death outcomes, including timeouts.
Read the tier from the account before escrow. An account without an upgrade starts at tier 1.
Reject invalid explicit tiers outside 1–3 before moving items. Do not accept online tier claims from the client.
Use a single tier per player in the simulation. Freeze it for the raid, including reconnects.
Record the tier in new replays. Preserve the previous one-slot rule and configured XP rate for old recordings with no tier.
Keep equipment out of protected slots. Keep item UIDs and stack counts intact. No new combat event or timer is necessary.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Launch | Existing entry | Existing entry cue | Existing transition | Owner sees purchased slots | Unchanged |
| Inventory | Existing item move | Existing local item cue | Existing slot highlight | Identify each protected slot | Unchanged |
| Death | Existing fall for all | Existing death cue | Existing body | Show actual protected returns and XP to owner | Existing spectator view |
| Extraction | Existing exit | Existing exit cue | Existing portal | Show confirmed rewards | Existing exit view |
| Refusal | Stay in hub | Existing refusal cue | No raid transition | Identify the affected item and slot | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — Given tiers 1, 2 and 3, when the server starts a raid, each player receives only their purchased protection. Add `WardParity.MixedRoster`.
2. **AC-2** — Given 100 earned XP, when the player dies, return 40, 48 or 55 XP and 1, 2 or 3 eligible items. Update [WardParity.DeathAndExtract](../../netcode/tests/ward_parity_test.cpp). Check 101 XP for rounding. Confirm 180 XP on extraction from 100 earned XP.
3. **AC-3** — Given protected items, when a player sorts, splits, equips or loots, enforce the same slot rules on each path. Add `Items.WardSlots` and `Stacks.WardSlots`.
4. **AC-4** — Given a reconnect and a replay, when the raid ends, compare both checksums and every returned UID. Add `RosterPlayers.WardReplay` and extend `wasm.spec.ts`. Run old replays unchanged.
5. **AC-5** — Given a tier 3 player, when the inventory opens, show 3 protected slots. Confirm one return per eligible item after death. Add `SPEC-0031 AC-5` in `multiplayer.feel.ts`. Verify desktop and touch layouts.
6. **AC-6** — Given an existing kit or an objective key, when protection applies, keep a single owner. Extend `Epic9Roster` and the [Citadel key test](../../combat_core/tests/citadel_reliquary_test.cpp) after the decisions in §8.

## 7. Test plan

Use the combined impact plan for simulation, account, replay, WASM and inventory UI changes.

The [local verification](../testing/progression-parity.md) covers XP under AC-1, AC-2 and AC-4.
The server tests checked 99, 100 and 101 XP. With 103 XP, the mixed squad retained 49, 56 and 41 XP at tiers 2, 3 and 1.
The WASM replay checked a player defeat worth 50 XP. The legacy player retained 25. Tiers 1, 2 and 3 retained 20, 24 and 27.
Inventory coverage for the additional slots remains open.

1. Join one raid with accounts at tiers 1 and 3.
2. Place eligible items in the first 3 bag slots. Record every UID.
3. Reconnect one player. Check the protected slots again.
4. Die and compare the body, account, report and replay.
5. Repeat with a portal extraction. Compare the final XP and items.

## 8. Out of scope and open questions

Keep Vault capacity, upgrade prices, first-pickup XP and recovered teammate gear separate.

- **Gameplay lead.** The GDD protects keys. The simulation drops every key. All 3 current keys are Bell Sigils. Confirm the objective key rule.
- **Persistence lead.** A new protected slot can contain existing equipment. Confirm how to handle it when the player launches the raid.

## 9. Changelog

- 2026-12-12 — Recorded the measured differences and the GDD targets before implementation.
- 2026-12-12 — Separated XP retention from inventory protection. AC-1, AC-2 and AC-4 can verify XP while the item decisions remain open.
