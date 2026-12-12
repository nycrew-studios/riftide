# SPEC-0025: Return recovered equipment to a fallen squadmate

| Field | Value |
|---|---|
| Status | Rejected (Pablo, 2026-12-12) |
| Owner | Pablo |
| Reviewers | Pablo |
| Created | 2026-12-11 |
| GDD sections | §3.3 "Physical Squad Recovery / Friend Sharing", §5.1 item 3 |
| Tracking | [#75](https://github.com/nycrew-studios/riftide/issues/75) |

## 1. Decision

**No return system.** Pablo, 2026-12-12: *"If Bea wants to give the sword back it should be up to her and their agreement as friends. We don't need to complicate the system."*

The game keeps today's behaviour:

1. Sera dies wearing her sword. Bea takes it from Sera's body and extracts.
2. The sword goes into Bea's Vault with 1 life less. It is not Market-eligible (F3, GDD §3.3).
3. If Bea wants to give it back, Bea brings it into a later raid with Sera and drops it for her. GDD §5.1 already says this: a survivor carries the gear out "to hand back next match".

The draft of 2026-12-11 proposed a `Return to <owner>` button, a returns tray for the owner, an owner tag in the bag and new lobby messages. All of it is withdrawn. No GDD change is necessary.

## 2. What the code does today (checked on `8d15f1b`)

This is now the intended behaviour.

| # | Fact | Source |
|---|---|---|
| F1 | An `ItemRef` keeps `owner` (the player slot that brought it in, `-1` for raid loot), `uid`, rarity, lives, perks, Mythic passive and `meta_flags`. | [`raid.h:305-326`](../../combat_core/include/combat/raid.h) |
| F2 | Items in a loadout get `owner = player_slot` and `ITEM_META_BROUGHT_IN`. They are never marked found in raid. | [`items.cpp:278-313`](../../combat_core/src/items.cpp) |
| F3 | A take by another player of an item that someone brought in clears `ITEM_FOUND_IN_RAID` and `ITEM_META_EXTRACTED`. `owner` and `uid` stay. A take by the owner changes no flag, so an item that a squadmate held once stays unmarked. | [`items.cpp:504-511`](../../combat_core/src/items.cpp) (`raid_take`) |
| F4 | A death removes 1 life from each **worn** durable item. An item at its last life shatters (`EV_ITEM_SHATTER`, scrap gold) and is not lootable. Bag items lose no life. | [`raid.cpp:332-361`](../../combat_core/src/raid.cpp) |
| F5 | The result line carries each home item with `owner` and `uid`. The server reads `uid` but ignores `owner`. | [`raid_log_file.cpp:83-110`](../../netcode/src/raid_log_file.cpp), [`saves_settle.cpp:264-316`](../../netcode/src/saves_settle.cpp) |
| F6 | Online, a carrier's extraction puts the item in the **carrier's** account. The settle reads the item's lives from the owner's escrow or from the owner's `last_raid.lost_dur`, so the death loss is applied once. Account `uid`s are unique across all saves, so the `uid` identifies the owner. | [`saves_settle.cpp:376-400`](../../netcode/src/saves_settle.cpp), [`saves_settle.cpp:466-489`](../../netcode/src/saves_settle.cpp), [`saves_uids.cpp:1-2`](../../netcode/src/saves_uids.cpp), test `Durability.AnItemTakenFromFallenPlayerReflectsDeathLifeLoss` ([`durability_test.cpp:147`](../../netcode/tests/durability_test.cpp)) |
| F7 | The Market mailbox (`MailEntry`) stores only `item`, `fir`, `count`, `uid`, and `dur` by `uid`. It drops rarity, perks, the Mythic passive and `origin`. A mail claim goes through `market_refusal`, so an account without Market access cannot claim. A mail entry is removed after `mailbox_days`. | [`market.h:70-88`](../../netcode/include/net/market.h), [`account_market.cpp:171-216`](../../netcode/src/account_market.cpp), [`account_market.cpp:22-30`](../../netcode/src/account_market.cpp), [`market.cpp:224-233`](../../netcode/src/market.cpp) |
| F8 | The raid host sends a player's result on the tick its outcome changes. A dead owner therefore settles before a carrier who loots the body can extract. | [`raid_host.cpp:1211-1245`](../../netcode/src/raid_host.cpp) |
| F9 | Local (offline) play has no second account. Bot allies do not carry the player's gear out. Squad recovery is online only. | [`localSettlement.ts`](../../web/src/meta/localSettlement.ts) (one account), [`main.ts`](../../web/src/main.ts) |
| F10 | The settlement view labels every extracted item `Extracted`, also brought gear. #76 fixes that label. | [`settlementView.ts:149`](../../web/src/ui/meta/settlementView.ts) |


## 3. Bugs found while checking (separate from this decision)

- **R1, a second wearer's death is not counted.** When Bea equips Sera's item and dies in the same raid, the sim removes a second life (F4). When Cy then extracts it, the server settle reads Sera's `lost_dur` first (F6) and gives back the life that Bea's death removed. Test `SquadRecovery.SecondWearerDeathIsNotCountedToday` in [`squad_recovery_test.cpp`](../../netcode/tests/squad_recovery_test.cpp) pins today's `dur [2,3]`. The fix should give `[1,3]`. Issue [#80](https://github.com/nycrew-studios/riftide/issues/80).
- **R2, a Market purchase loses item identity.** The Market mailbox keeps only `item`, `fir`, `count`, `uid` and `dur` (F7). A bought, cancelled or expired listing loses its rarity, perks and Mythic passive. Issue [#81](https://github.com/nycrew-studios/riftide/issues/81).

## 4. Changelog

- 2026-12-11 — Draft from issue #75 and the 2026-12-11 gameplay review: a return button, a returns tray and an accept step.
- 2026-12-12 — Pablo: a return gives no reward and no SPEC-0026 contribution.
- 2026-12-12 — Pablo: rejected. Friends agree on a hand-back between themselves, inside a raid. Kept the facts and the 2 bugs (R1, R2).
