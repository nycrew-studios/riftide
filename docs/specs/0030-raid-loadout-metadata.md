# SPEC-0030 — Preserve equipment attributes at raid entry

| Field | Value |
|---|---|
| Status | Implemented locally. Review pending. |
| Owner | Gameplay and persistence leads |
| Reviewers | Simulation, server and replay maintainers |
| Created | 2026-12-12 |
| GDD sections | [§§4.1–4.3 and 5](../gdd.md) |
| Tracking | [#23](https://github.com/nycrew-studios/riftide/issues/23), [#26](https://github.com/nycrew-studios/riftide/issues/26), [#79](https://github.com/nycrew-studios/riftide/issues/79), [#80](https://github.com/nycrew-studios/riftide/issues/80), [#81](https://github.com/nycrew-studios/riftide/issues/81) |

## 1. Problem

A player can equip an item with different attributes from the base item. The previous online launch path dropped those differences before the simulation started.
The loss can change a perk, a passive, remaining lives or the market label. It also prevents a replay from reproducing that loadout.

## 2. References

- [Local launch](../../web/src/main.ts) passes saved attributes to [WASM](../../wasm/combat_wasm.cpp). Use the same values for online entry.
- [Account escrow](../../netcode/src/saves.cpp) validates the saved attributes before it moves the kit.
  [Raid launch](../../netcode/src/raid_starter.cpp) uses the roster serializer to keep the attributes with each item.
- [The roster reader](../../netcode/src/roster_players.cpp) and [replay parser](../../combat_core/src/script_loadout.cpp) share a loadout format.
  [The recorder](../../combat_core/src/recording.cpp) must write the same attributes that the parser reads.

## 3. Player-facing behaviour

At launch, give each player the equipped and packed items from the server account. Keep the initial attributes through a reconnect.
Use the existing combat, death, recovery and extraction rules. Leave the original kit intact if launch fails.
Keep private inventory data out of enemy and spectator displays. Accept equipment values only from the server's saved kit in online play.

## 4. Rules and tunables

No new balance values, timers or events. Use [ItemMetaOverride](../../combat_core/include/combat/world.h) and the [item initializer](../../combat_core/src/items.cpp).

| Field | Default | Valid values |
|---|---|---|
| Rarity | Item definition | 1–5 |
| Perks | Item defaults | 3 ordered slots, each 0 for empty or 1–10 |
| Mythic passive | Item default | 0–3 |
| Durability | Item default | 3 or 4 maximum lives, 1 through maximum for usable items |
| Extracted | Explicit saved flag, then legacy eligibility | Boolean |

Preserve the distinction between an item brought into a raid and one found during that raid.
Keep the existing bag order and associate each attribute with the same UID and slot as its item.
Use null for an empty slot before another item. Keep its UID at zero and its metadata empty.
An empty Safe Pocket must stay empty. Do not move the first packed item into it.
Store optional overrides in `items.meta.worn` by slot name and `items.meta.bag` by index. Omit empty sections.
Allow old scripts without attributes. Reject malformed values before spawning an actor.
Do not restore broken equipment to full durability. Do not convert old durability points to lives.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD | Camera and haptics |
|---|---|---|---|---|---|
| Entry | Existing class pose | Existing entry audio | Existing rarity trim | Show saved item values | Unchanged |
| Play | Existing move frames | Existing hit cues | Existing passive cues | Use simulation values | Unchanged |
| Return | Existing settlement | Existing result cue | Existing outcome art | Show final lives and status | Unchanged |
| Failed launch | Remain in hub | Existing refusal | No raid effects | Keep original kit | Unchanged |

## 6. Acceptance criteria

1. **AC-1** — Given worn and packed items with different rolls, escrow and launch preserve each field. Extend `epic9_account_roster_test.cpp` and add `roster_players_test.cpp` for the roster reader.
2. **AC-2** — Given old and extended scripts, parsing preserves old checksums and refuses invalid attributes. Test in `recording_test.cpp` and `wasm.spec.ts`.
3. **AC-3** — Given the same rolled kit, the host, replay and WASM produce identical health, damage and checksums. Use the [#79 equipment comparison](../testing/progression-parity.md) and `verify_determinism.mjs`.
4. **AC-4** — Given a real extraction, a death or a failed launch, apply the existing result once. Verify in `durability_test.cpp` and `epic9_account_roster_test.cpp`.

## 7. Test plan

Use the combined impact plan for the simulation, replay and server paths. Include native tests for the new parser.

1. Equip a rolled weapon with 1 of 3 lives and a packed item with different perks.
2. Start a local server raid. Compare both items against the account before combat.
3. Reconnect and repeat the comparison.
4. Extract and compare the returned items with the recording and the account.

## 8. Scope and open questions

No changes to rarity balance, market policy, skill trees or the network protocol.
Use [the market rule](../../netcode/src/market.cpp#L120) for legacy saves. An explicit extraction flag takes priority. Otherwise use the found flag, which defaults to false.
The [replay fixture](../../replays/r30_rolled_kit.json) supplies both the roster and replay inputs for AC-3. No open design questions.

## 9. Changelog

- 2026-12-12 — Recorded the missing launch attributes and the parity checks.
- 2026-12-12 — Added slot preservation, validation, reconnect and replay tests. The host and the replay use the same raid XP setting.
