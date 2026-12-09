# Riftide Roadmap & Distributable Epics

> **North Star:** Ship a running, live online top-down extraction game that people can join up in and play together first — then execute the full UI visual revamp and cosmetic skins layer once the loop is proven.

## Locked Gameplay & Architecture Decisions
1. **Launch Classes (3):** `Swordmaster` (**2H Heavy Longsword**), `Ranger` (**Bow**), `Mage` (**Staff**). (`Assassin` and `Spear` remain out of scope for playable MVP.)
2. **No Blocking / No Shields:** Blocking (`GUARD`) and shields are retired. **RMB** is reclaimed as **Heavy Attack** across all 3 launch classes.
3. **Arc Raiders-Style Character Appearance:** Character body/armor/helm appearance is locked to the class base model (with a `skinId` hook for future cosmetic **Skins**). **Only the equipped weapon** swaps visually on the 3D rig. Equipped armor/headgear/accessories still drive full deterministic stats, weight, and durability in `combat_core` and display in inventory tooltips.
4. **Deterministic Sim Is Law:** All combat, loot, bot AI, extraction, and line-of-sight rules live in `combat_core/` (compiled to WASM with `-ffp-contract=off -fno-fast-math -fno-exceptions`).
5. **Leverage Existing Systems:** Reuse `combat_core`'s built-in deterministic player-bot AI (`combat_core/include/combat/bots.h`) and port `combat-mmo/netcode` (`Lobby`, `RaidHost`, `ClientSession`, `SaveStore`, `Market`, `Contracts`, `Skills`, `Friends`, `Bot Fill`) behind a browser-compatible `net::Transport`.

---

## Epics Index (`nycrew-studios/riftide`)

| Epic | GitHub Issue | Phase | Parallel Track | Summary |
|---|---|---|---|---|
| **Epic 1** | [#1](https://github.com/nycrew-studios/riftide/issues/1) | Playable MVP | Track A (Gameplay) | **Arc Raiders Appearance, 2H Swordmaster & Weapon-Only Visuals** — weapon-only 3D swaps, `skinId` hook, 2H Heavy Longsword Swordmaster, remove blocking, wire RMB Heavy Attack. |
| **Epic 2** | [#2](https://github.com/nycrew-studios/riftide/issues/2) | Playable MVP | Track A (Gameplay) | **Bot Raiders, Bot Squadmates & PvP Practice Loop** — expose `combat_core` bots & kits in WASM, allied squadmates + rival bot squads, spawn-ring placement, team/PvP HUD & practice controls. |
| **Epic 3** | [#3](https://github.com/nycrew-studios/riftide/issues/3) | Playable MVP | Track A (Gameplay) | **Core In-Raid Extraction & No-Block Combat Polish** — progressive container search, fallen player body looting, safe slot, downed/revive, seam interrupts, full 3-class skill kits, tactical minimap. |
| **Epic 4** | [#4](https://github.com/nycrew-studios/riftide/issues/4) | Playable MVP | Track B (Online) | **Authoritative Multiplayer & Online Server** — port `combat-mmo/netcode`, WebSocket/WebRTC `Transport`, WASM `ClientSession`, live HTTPS/WSS hosting with bot-fill. |
| **Epic 5** | [#5](https://github.com/nycrew-studios/riftide/issues/5) | Playable MVP | Track C (Meta UI) | **Meta-Game & Hub UI Port from `combat-mmo` (Functional First)** — port Hall, Dive, Inventory/Stash, Class/Skills, Merchants/Contracts, Market, Settlement & Settings behind a shared `MetaBackend` interface. |
| **Epic 6** | [#6](https://github.com/nycrew-studios/riftide/issues/6) | Playable MVP | Track D (Maps) | **Playable Raid Maps, Extraction Pacing & Balance** — multi-squad spawn zones, tiered loot POIs, PvE/Boss pacing, extraction balance, automated map & Playwright CI gates. |
| **Epic 7** | [#7](https://github.com/nycrew-studios/riftide/issues/7) | Post-MVP | Polish | **UI/UX Visual Revamp & Cosmetic Skins** — full visual redesign matching Riftide's painted top-down identity + cosmetic Skins catalog/locker built on Epic 1's `skinId` hook. |

---

## Splittable Child Issues (For Team Distribution)

### Epic 4 — Authoritative Multiplayer & Online Hosting ([#4](https://github.com/nycrew-studios/riftide/issues/4))
- [#8](https://github.com/nycrew-studios/riftide/issues/8) — **4A:** Port `combat-mmo/netcode` & `combat_server` into `riftide`
- [#9](https://github.com/nycrew-studios/riftide/issues/9) — **4B:** Implement Browser-Compatible `net::Transport` (WebSocket / WebRTC)
- [#10](https://github.com/nycrew-studios/riftide/issues/10) — **4C:** Compile `ClientSession` & Lobby Protocol into WASM + Web Net Client
- [#11](https://github.com/nycrew-studios/riftide/issues/11) — **4D:** Live Server Hosting, TLS/WSS & Automatic Bot-Fill Deployment

### Epic 5 — Meta-Game & Hub UI Port ([#5](https://github.com/nycrew-studios/riftide/issues/5))
- [#12](https://github.com/nycrew-studios/riftide/issues/12) — **5A:** Meta-Game Shell, Auth, Hall & Dive Screen
- [#13](https://github.com/nycrew-studios/riftide/issues/13) — **5B:** Inventory, Worn Loadout, Safe Slot & Stash
- [#14](https://github.com/nycrew-studios/riftide/issues/14) — **5C:** Class Picker, XP Progression & Skill Tree
- [#15](https://github.com/nycrew-studios/riftide/issues/15) — **5D:** Merchants (Buy/Sell/Barter/Repair/Loyalty) & Contracts Ledger
- [#16](https://github.com/nycrew-studios/riftide/issues/16) — **5E:** Player Market Tab
- [#17](https://github.com/nycrew-studios/riftide/issues/17) — **5F:** Post-Raid Settlement Summary & Settings Pages

---

## Parallel Workstream Map

```mermaid
flowchart LR
    E1["#1 Arc Raiders Visuals & 2H Swordmaster"] --> E2["#2 Bot Raiders & Squadmates"]
    E2 --> E3["#3 In-Raid Extraction & Combat"]
    E4["#4 Multiplayer Server & Web Transport"] --> Live["Playable Online Launch"]
    E5["#5 Meta-Game UI Port (MetaBackend)"] --> Live
    E6["#6 Maps, Pacing & Balance"] --> Live
    E3 --> Live
    Live --> E7["#7 UI Visual Revamp & Skins"]
```
