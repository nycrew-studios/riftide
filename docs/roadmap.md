# Riftide Roadmap — Alpha to Closed Beta

> **Strategic Sequence:** Lock in **Core Infrastructure** and **Base Gameplay Readiness** first (work we need no matter what), then execute **Game, Audio, Mobile & Mechanics Polish** for a high-bar Closed Beta.
>
> **Visual 1-Page Roadmap:** Open [roadmap.html](./roadmap.html) in any browser for the interactive single-page diagram.

---

## Locked Gameplay & Architecture Decisions
1. **Launch Classes (3):** `Swordmaster` (**2H Heavy Longsword**), `Ranger` (**Bow**), `Mage` (**Staff**).
2. **No Blocking / No Shields:** Blocking (`GUARD`) and shields are retired. **RMB** is chargeable **Heavy Attack** across all 3 launch classes.
3. **Arc Raiders-Style Appearance:** Body/armor appearance is driven by class + cosmetic `skinId` (zero stats). **Only the equipped weapon** swaps visually on the 3D rig; equipped armor & accessories drive deterministic stats, weight, and durability in `combat_core`.
4. **Deterministic Sim Is Law:** All combat, loot, bot AI, extraction, and LOS rules live in `combat_core/` (compiled identically to native `combat_server` and browser WASM).

---

## Phase 0 — Foundation Complete (Shipped & Friends-Tested on `main`)

| Epic | GitHub Issue | Status | Summary |
|---|---|---|---|
| **Epic 1** | [#1](https://github.com/nycrew-studios/riftide/issues/1) | Closed | Arc Raiders appearance, 2H Swordmaster, weapon-only 3D swaps & RMB Heavy Attack |
| **Epic 2** | [#2](https://github.com/nycrew-studios/riftide/issues/2) | Closed | Bot Raiders, Bot Squadmates & PvP Practice Loop |
| **Epic 3** | [#3](https://github.com/nycrew-studios/riftide/issues/3) | Closed | Core In-Raid Extraction, Safe Pocket, Downed/Revive & Tactical Minimap |
| **Epic 4** | [#4](https://github.com/nycrew-studios/riftide/issues/4) ([#8](https://github.com/nycrew-studios/riftide/issues/8)–[#11](https://github.com/nycrew-studios/riftide/issues/11)) | Closed | Authoritative Multiplayer (`netcode`), Hardened WS Transport, WASM `ClientSession` & Bot-Fill Hosting |
| **Epic 5** | [#5](https://github.com/nycrew-studios/riftide/issues/5) ([#12](https://github.com/nycrew-studios/riftide/issues/12)–[#17](https://github.com/nycrew-studios/riftide/issues/17)) | Closed | Meta-Game Hub (`Class Picker`, merged `Dive`, Zero-Scroll Grid Inventory & 3-Col Loot Drawer, Skills, Merchants/Contracts, Market, Settlement, Settings) |
| **Epic 6** | [#6](https://github.com/nycrew-studios/riftide/issues/6) | Closed | Authored Multi-Squad Spawns, Tiered Loot POIs, Quadrant Seams & Pacing Gates |
| **Epic 7** | [#7](https://github.com/nycrew-studios/riftide/issues/7) | Closed | Painted Obsidian-Brass UI Revamp, Bespoke SVG Icons & Zero-Stat Cosmetic Skins Locker |
| **Epic 8** | [#19](https://github.com/nycrew-studios/riftide/issues/19) | Closed | Supabase Auth (Guest + Discord/Google), Edge JWT Gateway & Postgres ACID Economy Persistence |

---

## Path to Closed Beta (Infrastructure → Base Gameplay → Polish)

### Phase 1 — Core Infrastructure *(Always Needed First)*
- **Epic 9 ([#23](https://github.com/nycrew-studios/riftide/issues/23)):** **Unified Auth, Multi-Character Roster, Live Supabase Cutover & Online Meta Parity**
  - Split `accounts` (auth, shared Stash/Gold/Friends/Skins) + `characters` (per-character name, class, level, XP, skill tree, worn kit & bag), upgrade Step 1 into Character Select/Create/Delete with Supabase Guest/Discord/Google login inside `MetaHubShell`, launch live Supabase + RLS audit, and verify 2-account online parity (Stash, Market, Friends, Merchants/Contracts, Mid-Raid Rejoin).
- **Epic 10 ([#24](https://github.com/nycrew-studios/riftide/issues/24)):** **Production Hosting, CI/CD Deploy Pipeline, Telemetry & Load Soak**
  - Public HTTPS/WSS + Caddy Auto-TLS, CI-matched WASM + `combat_server` artifact deploys, graceful raid-draining restarts, automated backups, Beta telemetry (`raid_runs`) + in-game Bug Report modal, and 6+ concurrent raid soak test.

### Phase 2 — Base Gameplay Readiness *(Always Needed)*
- **Epic 11 ([#25](https://github.com/nycrew-studios/riftide/issues/25)):** **In-Raid Readability, Extraction Pacing & First-Raid Onboarding**
  - Off-screen Extraction Rift edge-compass indicators, compact Kill Feed, tuned 6–10 minute live raid timers (`loop_short` / `loop_test`), and a dismissible 60-second first-raid contextual guide.
- **Epic 12 ([#26](https://github.com/nycrew-studios/riftide/issues/26)):** **Core Combat Feel, Live Skill-Tree Parity & Class Balance**
  - Live Skill-Tree passives & Q/E/R bindings parity across WASM & `combat_server`, 3-class TTK/stagger/heavy-charge tuning, bot difficulty curves, and multi-map queue rotation.

### Phase 3 — Game & Mechanics Polish *(After Core Infra & Base Gameplay)*
- **Epic 13 ([#27](https://github.com/nycrew-studios/riftide/issues/27)):** **Audio Landscape, Spatial Combat Mix & 3D Hub Presentation Polish**
  - Per-map ambient beds, spatial weapon/spell impact & UI foley, live 3D hero previews in `Dive` lineup / Paper-Doll / Skins locker, and expanded unlockable zero-stat skins.
- **Epic 14 ([#28](https://github.com/nycrew-studios/riftide/issues/28)):** **Mobile/Touch Ergonomics, Performance & Post-Beta Mechanics Depth**
  - Physical-phone `844×390` touch ergonomics & thermal FPS pass, Meshopt/KTX2 optimization, WAN packet-loss WebRTC/WebTransport evaluation, and post-Beta content runway.

---

## Phase Flow Diagram

```mermaid
flowchart TD
    P0["Phase 0: Foundation Shipped (#1–#8, #19)<br/>Deterministic Sim · Online WS · Hub UI · Maps · Skins · Supabase Backend"]
    P1["Phase 1: Core Infrastructure First (#23, #24)<br/>Unified Hub Auth · Live Supabase RLS · HTTPS/WSS CI/CD · Telemetry · 6-Raid Soak"]
    P2["Phase 2: Base Gameplay Readiness (#25, #26)<br/>Rift Edge-Compass · Kill Feed · 6–10m Pacing · Onboarding · Live Skill-Tree & Class Balance"]
    P3["Phase 3: Game & Mechanics Polish (#27, #28)<br/>Ambient & Combat Audio · 3D Hub Previews · Mobile Touch Ergonomics · Perf & Transport Runway"]
    BETA["Closed Beta Launch<br/>0 P0 Dupes · 40–60% Extract / <10% Timeout · 60 FPS Desktop / 30+ Mobile · <5m Onboarding"]

    P0 --> P1 --> P2 --> P3 --> BETA
```
