# Riftide: Satchel, Loot & Vault (design notes)

Entry: `inventory/index.html` (vanilla HTML/CSS/JS, no build step). It links `../shared/tokens.css` first and builds on its `--rt-*` tokens.

| URL | Opens |
|---|---|
| `index.html?from=hud` | **Journey A**: loot a vault chest mid-raid, over the dimmed raid world |
| `index.html?from=hud&view=pack` | **Journey B**: the satchel only (what Tab opens mid-raid) |
| `index.html?from=lobby` | **Journey C**: the hub Vault & Kit |
| add `&device=touch` | the same journey in an 844×390 touch-landscape frame |

- **Raid close:** the Close button and Esc both go to `../hud/index.html?step=play`.
- **Hub back:** the hub back button goes to `../lobby/index.html`.
- **Prototype rail:** a dashed strip at the bottom of the page switches journeys and viewport and ticks off each step of the flow. It is presenter chrome, not game UI, and sits in its own row so it never covers the panels.

## Direction: "torch-ink satchel"

Mid-raid, the bag is a tool you use while you can still be killed, so the layout leaves the middle of the screen to the game.

- **Two panels on opposite edges.** The coffer is a narrow list on the left and the satchel is a column on the right. About 45% of the screen in the middle stays the live (dimmed) world, with a footsteps cue on top.
- **Quiet surfaces.** Panels are matte obsidian with a brass hairline rim.
- **Colour roles.**
  - Parchment for text.
  - Brass for structure.
  - Amber for "you / selected".
  - Teal for "safe / valid / extracted".
  - Red only for danger and refusals.
- **Fonts.**
  - Cormorant SC for panel and section titles.
  - Alegreya Sans for UI and item names.
  - JetBrains Mono for every number (kg, gold, lives, counts), so values line up in columns.

## Components

Each component carries a `/* Component: Name */` (CSS) or `<!-- Component: Name -->` (HTML/JS template) comment so it can be ported to the plain TypeScript DOM UI.

| Component | Role |
|---|---|
| **ItemSlot** | The one slot used everywhere: coffer rows, pack grid, belt, Safe Pocket, loadout and vault. See its anatomy below. |
| **SlotCell** | ItemSlot plus a caption *under* it (Helmet, Gloves, belt key `1`–`4`, "Kept", "Shrine II"). Captions never sit on the art. |
| **ChannelRing** | A progress ring for channels. It uses the same look as the HUD's revive / extract / drink rings. Two copies run in sync: one in the coffer header and one in world space above the coffer. |
| **ChestPanel** | The coffer column: search status, a sting line for Rare or Mythic finds, unsearched skeleton rows, revealed rows, and Take all. |
| **TakeAllGuard** | An inline overweight warning (not a modal). It shows the weight you would end at and the speed penalty, with three choices: *Take what fits* (best value per kg first), *Take all anyway*, *Cancel*. |
| **SatchelPanel** | The raid satchel: header with Close, carry meter, LoadoutDoll, BeltAndPocket, PackGrid and DropZone. In the hub the same panel becomes **KitPanel**. |
| **LoadoutDoll** | 1 class weapon (large slot) + Helmet, Chest-piece, Gloves, Boots. |
| **BeltAndPocket** | The 4-slot Tactical Belt and the Safe Pocket. The pocket has 3 slots: 1 open, the other 2 locked behind Ward Shrine II and III, shown hatched with a lock. A note under it says what the pocket keeps and what it costs (the Extracted tag). |
| **PackGrid** | A 5 × 4 pack with a count and Sort. |
| **CarryMeter** | Shows kg against the 30 kg limit, the speed band (Light ≤15 / Medium ≤24 / Heavy ≤30 / Overweight) as a bar glyph plus text, and a ghost segment previewing an item's weight while you hover it. |
| **CompareCard** | The tooltip on hover or keyboard focus. On touch, a long-press opens it as a bottom sheet with action buttons. Contents: full name, tier and shape, lives, Extracted / not extracted (and whether the item can go on the Market), stats with ▲/▼ deltas against the worn piece, perks, weight with the resulting carry, value, a class-lock warning, and a last-life warning. |
| **RefusalTip** | Flashes the refused slot red, shakes it twice, and shows the specific reason next to the slot (for example "Weapons and armour can't go in the Safe Pocket"). |
| **ActionToast** | Confirms drops (with Undo), Take all results and crossing into Overweight. |
| **DropZone** | The raid footer target: drag onto it, or select an item and press X. |
| **DragGhost** | The pointer-driven drag image (works for mouse and touch). |
| **ThreatCue** | A world-awareness chip ("Footsteps · north-east, close") that stays visible while the bag is open. |
| **WorldMock** | The dimmed slate floor with self, ally, enemy and coffer discs. |
| **HubBar**, **VaultPanel**, **GoldAtRisk** | Hub only. VaultPanel has filter chips with counts (All / Weapons / Armour / Supplies / Valuables), a grid and a legend. GoldAtRisk shows the live total, its split, the change since your last move, and last-life warnings. |
| **PrototypeRail** | Presenter-only controls. |

### ItemSlot anatomy (no text over the icon)

```
┌───────────────┐   pip (TL)   rarity shape + colour: ● T1 ▲ T2 ◆ T3 ⬢ T4 ★ T5
│◆           ✪ │   seal (TR)  Extracted (teal rosette) · hub: dashed rosette = not extracted
│    [ icon ]   │   frame      weight grows with tier: 1px → 2px → inset double → gold + crimson
│◇◇◆       ×2 │   lives (BL) diamonds, hollow = lost life, red when on the last life
└───────────────┘   count (BR) stack size · amber notch on top edge = new since the last dive
```

- **Full name.** The name is always available in full: in the CompareCard on hover or focus, and in the row variant (coffer, touch lists), where it wraps instead of truncating.
- **Row variant.** The same component with `slot--row` adds the name, a "tier · kind" line, and weight and value in mono.

### Interaction model

| Input | Desktop | Touch |
|---|---|---|
| Compare | hover / keyboard focus | long-press (sheet with actions) |
| Quick-move | Shift-click, right-click, Shift+Enter | tap |
| Place | drag, or click (pick up) then click a target | drag (grid slots), or sheet actions |
| Drop (raid) | drag to DropZone, or X / Delete | sheet → Drop |
| Cancel / close | Esc (closes tooltip, then guard, then selection, then the satchel) | sheet close |

- **Valid targets light up.** While an item is picked up or dragged, every valid slot gets a teal outline. If you try an invalid one, it is refused with a specific reason.
- **Where quick-move sends an item:**
  - Gear goes to an empty matching slot, and swaps when used from the pack or vault.
  - Supplies go to the belt (stacking first).
  - Valuables in the pack go to the Safe Pocket.
  - Everything else goes to the pack.
  - In the hub, anything outside the vault goes back to the vault.

## Tokens added (local to `inventory/`, all on `:root`)

| Token | Value / use |
|---|---|
| `--inv-1 … --inv-6` | 4 / 8 / 12 / 16 / 24 / 32 px spacing |
| `--inv-fs-cap / meta / body / h3 / h2 / num` | 13 / 14 / 16 / 18 / 24 px, and `clamp(22px, 2vw, 28px)` for the single big number (gold at risk) |
| `--inv-panel`, `--inv-panel-edge` | aliases of `--rt-panel`, `--rt-brass-rim` |
| `--inv-line`, `--inv-line-strong` | parchment hairlines at 12% / 22% |
| `--inv-slot-bg`, `--inv-slot-hover` | slot wells |
| `--inv-world-dim` | dims the raid world behind the bag (42%, the world stays readable) |
| `--inv-shadow`, `--inv-glow-amber` | shadow tinted to obsidian, selected-item glow |
| `--inv-slot`, `--inv-slot-lg`, `--inv-slot-row` | 64 / 96 / 56 px at 1920. Container queries drop them to 56 / 80 / 52 below 1500 px wide and 46 / 56 / 44 in compact touch. |
| `--inv-radius-s`, `--inv-radius-m` | 3 px inner, 6 px panels |
| `--inv-col-chest`, `--inv-col-satchel`, `--inv-edge` | 380 / 500 / 32 px (320 / 432 / 24 at 1280) |
| `--inv-reveal-ms`, `--inv-dur-sting`, `--inv-dur-refuse`, `--inv-ease-in` | search tick 640 ms, rarity pulse 560 ms, refusal shake 320 ms |
| `--inv-z-*` | world 0 · app 10 · refusal 40 · tooltip 45 · toast 46 · drag 60 · prototype rail 70 |

I changed nothing in `shared/tokens.css`. Rarity uses `--rt-t1…t5` and `--rt-t5-accent`; motion uses `--rt-ease-out`, `--rt-dur-fast` and `--rt-dur-med`.

## What changed vs today, and why

| Today | Now | Why |
|---|---|---|
| "WPN / HEAD / BODY / LOOT" painted over item art | No text on the art. Empty slots show a faint line glyph and the slot name sits underneath. | The icon is the information; labels belong outside it. |
| Truncated names ("Healing po…", "SWORDMAST…") | Coffer and touch lists use rows where names wrap in full; grids show the full name in the CompareCard. | Names are the thing you decide on mid-raid. |
| One wide modal with container, gear and pack at equal weight, lots of dead space | Two panels on opposite edges. The coffer is a narrow list (the thing you're acting on); the satchel is a dense column. The centre stays open. | You can still see the enemy that is walking toward you. |
| Inconsistent type: huge sans "CARRY 13.1kg / 30.0kg" next to 9 px labels | A six-step scale, 13 px minimum. Numbers always in mono at body size; one big number per panel at most. | Hierarchy comes from role, not from whichever component shouts. |
| Rarity only as a tiny "T1" tag | Tier colour, plus a shape pip (●▲◆⬢★), plus frame weight, plus a T5 crimson inner rim. The reveal pulse scales with tier, and Rare or Mythic finds get a sting line. | Colour-blind safe, readable at a glance, and the moment of finding something good actually feels different. |
| No durability in the grid | Lives diamonds on every gear slot, red on the last life, plus a last-life warning in compare and in the hub risk panel. | Lives are what you actually stake on death. |
| HANDS / FEET | **Gloves / Boots**, plus Helmet and Chest-piece. The class weapon gets a larger slot. | Matches the GDD loadout. |
| "SAFE 0" cell mixed into the pack grid | A separate Safe Pocket block: 1 open slot plus 2 locked slots with their unlock source, and a note on what it keeps and that saved items lose the Extracted tag. | The rule is learnable from the UI itself. |
| Refusals were silent or generic | The refused slot flashes and shakes, with the exact reason next to it (Safe Pocket, belt-only supplies, wrong armour slot, class-locked weapons, locked pocket slots). | Matches the brief's refusal-feedback rule. |
| Take All with no weight warning | Take all shows its kg. Going past 30 kg opens an inline warning: *Take what fits*, *Take all anyway* or *Cancel*. The carry meter shows Light/Medium/Heavy/Over bands and a hover preview. | Overweight is a choice the player should make on purpose. |
| Mobile 844×390: two giant icons and nothing else | A compact layout: the coffer as rows (name, tier, kg, value) on the left, and the satchel on the right with tabs (Gear / Belt & pocket / Pack). Tap = quick-move, long-press = compare sheet with actions, targets ≥ 44 px. | Every action from desktop is reachable by touch. |
| Hub vault: text overlays, all items look alike, no listing state | The same ItemSlot. Filters with counts. A new-since-last-dive notch. Extracted and Market-listable vs not extracted. Durability visible. A live **Gold at risk** panel with a change indicator and last-life warnings. | Equipping for the next dive should show what you stand to lose. |

## Sample data & known gaps

- **Sample values.** Item names, stats, values, the 650 g purse and the coffer contents are sample values for the prototype, not balance data.
- **Reused art.** There is no dedicated art for Vision Flares, so they reuse `crate.webp` (as today's hub does). The Charter Longsword, Arming Sword and Rift-forged Greatsword all use `sword.webp`, told apart by their tier frames.
- **Moving while searching.** The search does not actually get cancelled by movement here; the status line only states the rule ("Hold still: moving cancels").
- **Untested.** I did not run, render or test the prototype in a browser. The layout at 1920×1080, 1280×720 and 844×390 is written against container queries but has not been checked visually.
- **Tab.** The page does not take over the Tab key, so keyboard focus still works. Esc closes, and the HUD is expected to open this page with Tab.
