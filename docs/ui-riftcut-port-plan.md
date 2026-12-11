# Riftcut UI: decision and implementation plan

| Field | Value |
|---|---|
| Status | **Decided** (Pablo, 2026-12-11) |
| Decided design | Riftcut Ledger, **design 2** with raid density: [`docs/ui-open-design/prototype/riftcut-d2/`](ui-open-design/prototype/riftcut-d2/index.html) |
| Kit (source to port) | [`riftcut-d2/shared/riftcut.css`](ui-open-design/prototype/riftcut-d2/shared/riftcut.css) + [`KIT_NOTES.md`](ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md) |
| Direction | [`riftcut-d2/ART_DIRECTION.md`](ui-open-design/prototype/riftcut-d2/ART_DIRECTION.md) · history in [ui-open-design-exploration.md](ui-open-design-exploration.md) §6–§9 |
| Specs | [0011](specs/0011-ui-tokens-and-rarity-language.md) tokens & kit · [0012](specs/0012-item-slot-component.md) ItemSlot · [0013](specs/0013-kit-bar-and-tactical-belt.md) kit bar & belt · [0014](specs/0014-deploy-veil-and-raid-brief.md) deploy veil · 0015–0018 (Draft) |

## 1. What was decided

1. **Look:** the Riftcut kit as built:
   - ink-outlined faceted chrome
   - one shard banner per screen
   - field-ledger paper for reading
   - paper plate tiles for icons
   - state-coloured rows
   - cost chits
   - prompt footer
   - Big Shoulders Display + Barlow + Spectral
2. **Flow:** the game's own.
   - **Hub:** a top tab bar (Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings). Skins are equipped in **Class** and bought in **Store**; the Locker tab goes away.
   - **Dive tab:** Party → Map → Dive.
   - **Placement:** design 2's, not today's.
3. **Raid:**
   - The centre of the screen stays clear; loot is on the left and the satchel on the right.
   - Every in-progress action (drink, search, revive, being revived, downed, extraction charge and channel) is in the **action bar above the kit bar**. Nothing shows as a centre ring.
   - Chrome is **smaller and see-through** (`.rc-raid`). It turns solid while you point at it.
4. **Fiction:** no guild.
   - The world is ending, ruptures spew monsters, and raiders go in, clear them, close or stabilise the ruptures, and get out.
   - The hub is the **Sanctuary**.

## 2. Where the code is today (survey, 2026-12-11)

- **No framework.** Each screen is a TypeScript class that builds DOM with an `el()` helper plus template `innerHTML`. `render(state)` is fed per frame from `main.ts`.
- **Entry points:**
  - root: `ui/hud.ts` (`RaidHud`, 1545 lines)
  - hub: `ui/meta/metaShell.ts` (601 lines) plus one file per tab in `ui/meta/*Tab.ts`
  - raid pack and loot: `ui/lootDrawer.ts` (741 lines)
- **CSS:** nine global stylesheets imported in `main.ts`, about 8,100 lines in total, including `style.css` (2418) and `meta/meta.css` (2231).
  - There is no `tokens.css` and no `.rc-*` class yet.
  - About 220 `font-size` declarations are under 12 px.
  - There are about 270 raw hex colours.
  - No fonts are loaded at all; everything falls back to system fonts.
- **Progress feedback today** is text and bars:
  - revive, extraction channel and portal charge: `%` inside `.interact-prompt`
  - downed / give-up: the downed panel's bars
  - search: `.scan-progress-fill` in the loot drawer
  - drink: since SPEC-0002 merged, `drinkProgress()` (`feedback/drinkFeedback.ts`) gives the 0.75 s commit as 0..1 and the snapshot carries `regenHp` / `regenTicks`; today they drive a radial fill on the belt slot and a ghost on the HP bar.
  - revive: since SPEC-0001 merged, `feedback/reviveRing.ts` draws a **world-space** ring under the pair for everyone in view. That stays (a world marker, not HUD); only the self-HUD "bleed ring" of SPEC-0001 §3.1 moves into the action bar.
  - The data already exists in `RaidStatusInfo` (`heroRevivingProgress`, `heroBeingRevivedProgress`) and `SeamInfo` (`channelProgress`; portal charge from `chargeTicksLeft` / `chargeTicksTotal`). `RaidStatusInfo.chargeProgress` is the heavy-attack charge, not the portal.
- **Refusals** go through one centre banner, `showBanner()` in `main.ts`. `EV.ITEM_REFUSED` has a single generic message.
- **Belt mismatch:** the client has `CONSUMABLE_BELT_SIZE = 5`; the sim has `kBeltSlots = 4`.
- **Art:** `docs/ui-open-design/prototype/assets` is byte-identical to `web/public/ui`, so the port needs **no new raster art**.
- **Tests:**
  - `web/tests/visual.spec.ts` (Gates 6, 10, 11, 12) asserts DOM rect overlaps and element presence at 1920×1080, 1280×720 and 844×390 `?touch=1`.
  - The gates depend on stable selectors: `#loot-drawer`, `#tactical-minimap`, `#consumable-belt`, `#dive-quick-btn`, `.meta-nav-btn[data-meta-tab]`, `.hud-tl/.hud-tr/.skill-bar`, and others.

## 3. How we port (rules for every phase)

- **Port, don't rewrite.** Keep each existing TS class and its `render(state)` contract. Change the DOM it emits to the kit's classes, and keep the IDs and `data-*` attributes the visual gates use (or update the gate in the same PR).
- **The kit goes in once, as CSS.** It lives under `web/src/ui/riftcut/` and is split to stay under 600 lines per file:

  | File | Holds |
  |---|---|
  | `tokens.css` | `--rc-*`, `--rt-t1..5` |
  | `facet.css` | the recipe, type helpers |
  | `surfaces.css` | panel, ledger, tile, row, cost |
  | `controls.css` | btn, key, prompt, tabs, tag, topnav |
  | `hud.css` | bar, ability, medallion, ring, action, toast, raid density |

  Load these **after** the legacy sheets. Each screen opts in by using `.rc-*` classes, so nothing un-ported changes.
- **No gameplay in TypeScript** (AGENTS.md rule 1).
  - Belt size, refusal reasons and progress values come from `combat_core` / the snapshot.
  - The UI only displays them.
  - Where a reason or progress value is missing, the sim emits it.
- **Each phase is one PR into `main`** with its spec. Run `make test-plan` / `make test-changed`; UI paths select the build, the HUD/meta Vitest specs and the 3-viewport Playwright gates. Look at the screenshots before calling a phase done.
- **Performance check per raid phase.**
  - The HUD sits over the WebGL canvas.
  - `filter: drop-shadow` and `clip-path` on elements that change every frame are the risk.
  - Keep per-frame updates to `transform`, `width` and `textContent`, and put the ink shadow on static wrappers.
  - Measure frame time in the 1280×720 raid before and after.

## 4. Phases

| # | Phase | Spec | Main files | Depends on | Size |
|---|---|---|---|---|---|
| **0** | **Foundations:** port the kit to `web/src/ui/riftcut/*.css`; self-host the fonts (`web/public/fonts`, woff2, ≤ 250 KB, all SIL OFL); add `tokens.css`; add `uiTokens.spec.ts` (contrast pairs, 12 px floor in kit files, no `feTurbulence`). Update SPEC-0011 to point at the design 2 kit. | 0011 | new `web/src/ui/riftcut/`, `web/public/fonts/`, `main.ts` imports | — | S |
| **1** | **Hub shell + Dive flow:** `.rc-topnav` in `metaShell.ts` with tabs Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings (`MetaTabId` keeps its ids where they exist; labels change; new `class` and `store` ids; `skins` is retired as a tab). Dive tab becomes Party → Map → Dive step chips (`diveTab.ts` 700 lines → split into party, map and recap modules). Sanctuary scene un-blurred behind. Remove "Guildhall" copy everywhere (`metaShell`, `hud.ts`, `art.ts` labels, settlement button text). | **0015** (new) | `ui/meta/metaShell.ts`, `diveTab.ts`, `diveOnlinePanel.ts`, `classPickerView.ts` | 0 | M |
| **2** | **ItemSlot + Vault & Kit:** one `createItemSlot()` (paper plate tile, tier band + shape pip, lives, Extracted seal, count) replacing `createItemTile`. Vault & Kit gets design 2's vault grid, kit column and docked ledger. | 0012 | `ui/inventoryGrid.ts`, `ui/itemTooltip.ts` → ledger, `ui/meta/inventoryTab.ts` | 0 | M |
| **3** | **List + ledger screens:** Sanctuary stations (keystone), Merchants, Market, Contracts (from Dive), Class (mastery + GDD §6.1 unlock track + **skin picker**, moved from `skinsTab.ts`; **no passive tree on screen**), **Store** (GDD §8.2 Cosmetic Shop: buy skins; mastery and prestige skins never for sale), Settings restyle. | **0016** (new) | `sanctuaryTab.ts`, `merchantsTab.ts`, `marketTab.ts`, `settingsTab.ts`, `skinsTab.ts` → new `classTab.ts` + `storeTab.ts` | 1, 2 | M |
| **4** | **Raid HUD:** split `hud.ts` (1545 lines) into frame, kit bar, top-right stats, feed and touch modules. Kit bar by role (LMB · RMB · Shift · Q · E · R) with control-scheme keycaps and a conic cooldown sweep. Cut the **belt to 4** (`CONSUMABLE_BELT_SIZE` → 4, matching `kBeltSlots`). Restyle the minimap and kill feed. Add **raid density** (`.rc-raid`, smaller sizes from design 2). | 0013 | `ui/hud.ts`, `sim/consumables.ts`, `ui/minimap.ts`, `ui/killFeed.ts`, `main.ts` render wiring | 0, 2 | L |
| **5** | **Action bar + refusals:** `.rc-action` above the kit bar, driven by `RaidStatusInfo` (reviving, being revived, downed bleed-out) and `SeamInfo` (portal charge, seam channel), container scan, and drink (`drinkProgress()` for the commit, `regenHp`/`regenTicks` for the regen tag; SPEC-0002 is merged, so nothing blocks it). Downed controls follow SPEC-0001: Hold G call for help, Hold F give up; an interrupted revive names its cause (Moved / Hit / Out of reach) on the bar. `.interact-prompt` keeps only the verb. Refusals move from the centre `showBanner` to a pinned toast beside the control, with **reason codes from the sim** (`EV.ITEM_REFUSED` payload, cooldown / mana / full-HP reasons). | **0017** (new) | `ui/hud.ts` (new `actionBar.ts`), `main.ts` event switch, `combat_core` event payloads, `wasmBridge.ts` | 4 | M (+ sim) |
| **6** | **Loot + satchel as side panels:** split `lootDrawer.ts` (741 lines): coffer column on the left, satchel on the right, centre clear, compare ledger beside the hovered item; search progress goes to the action bar; Take all on **F**; Safe Pocket and belt refusals with exact reasons. | **0018** (new) | `ui/lootDrawer.ts`, `inventoryGrid.ts` | 2, 5 | M |
| **7** | **Moments:** deploy veil and folding brief (no countdown ring); Extracted / Fallen settlement over the paintings. | 0014 | `ui/onboardingStrip.ts`, new deploy veil, `ui/meta/settlementView.ts` | 4 | S–M |
| **8** | **Cleanup:** delete legacy rules no longer used (`style.css`, `meta.css`, `aaaTheme*.css`, `artTheme*.css`, `themeRevamp.css`); enforce SPEC-0011 AC-1 (no raw hex outside tokens) and AC-3 (no text under 12 px) across `web/src/ui`; bring every UI file under 600 lines. | 0011 | all UI CSS | 1–7 | M |

**Order and parallelism.**
- Phase 0 first.
- Then two tracks can run in parallel:
  - **hub track:** 1 → 3
  - **raid track:** 4 → 5 → 6 → 7
- Phase 2 (ItemSlot) feeds both tracks, so it goes right after 0.
- Phase 8 is last.

**Done for each phase:**
- The prototype screen and the game match by eye at the three viewports.
- The applicable `make test-changed` gates exit 0.
- Selectors the gates use still resolve.
- No new file is over 600 lines.

## 5. New specs (written 2026-12-11, Draft)

- **SPEC-0015 Hub shell and Dive flow:**
  - top tab bar
  - `class` and `store` tab ids; `skins` retired as a tab
  - Party → Map → Dive state (where it lives in `MetaSnapshot`, URL-less)
  - Sanctuary backdrop
  - no-guild copy pass
- **SPEC-0016 List + ledger screens:**
  - shared `ListLedgerView` (rows, ledger, cost chits, prompt footer, Q/E/Enter/Esc)
  - Sanctuary, Merchants, Market, Contracts, Class and Store use it
  - Class: mastery track + skin picker (equip); Store: cosmetic shop (buy; no gold, no gear; mastery and prestige skins earn-only)
- **SPEC-0017 Action bar and pinned refusals:**
  - progress sources per action
  - stacking rules (downed + being revived)
  - amends SPEC-0001 §3.1: the self-HUD bleed ring becomes the downed bar; Hold G / Hold F stay
  - sim reason codes
  - feel matrix
- **SPEC-0018 Raid loot side panels and raid density:**
  - coffer and satchel placement
  - centre-clear rule as a visual-gate assertion (no HUD rect inside the middle 40 % × 40 %)
  - alpha knobs and hover-solid behaviour
  - `prefers-contrast` fallback

## 6. Decisions (Pablo, 2026-12-11)

1. **Skins.** Keep them. Equip in the **Class** tab, buy in a new **Store** tab. The Locker tab is retired.
2. **Passive tree.** Left out for now: still "coming soon" in the GDD (§3.4, planned), but **nothing about it is shown in the UI**. AGENTS.md rule 8 ("no skill trees") needs no change until the tree is built.
3. **Lore.** Written into the GDD (§6.3 World Premise, change log 2026-12-11): the world is ending, raiders close or stabilise the ruptures, no guild.
4. **Drink progress.** SPEC-0002 has merged into `main` (and into this branch), so the drink bar is part of Phase 5 with no wait.
5. **Fonts.** Confirmed: Big Shoulders Display, Barlow / Barlow Semi Condensed, Spectral, self-hosted in Phase 0.

**Specs updated by this plan:** SPEC-0001 §3.1 says the HUD shows a "bleed ring"; under this design that progress is the downed bar in the action bar (SPEC-0017 amends it). Its world-space revive ring is unchanged.
