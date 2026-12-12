# Riftide · Guildhall lobby + settlement — design notes

Exploratory concept. Entry: `lobby/index.html`. Vanilla HTML/CSS/JS, no build step.
Every component in the file carries a `/* Component: Name */` comment.

**Direction: "Guildhall war-table."** The guildhall art stays full-bleed. On top of it sits a single table: who goes (hero), what they carry (readiness), where they go (expedition), and one way in (DIVE). Brass marks structure, amber marks the one primary action, teal marks safety and the Rift (Extracted tags, Rift Storm, open Safe Pocket), and danger red marks what you can lose.

## Connected loop

```
Lobby ──DIVE──▶ ../hud/index.html?step=deploy ──▶ Raid HUD ──▶ Loot/Pack
  ▲                                                               │
  └── Return to Guildhall ◀── lobby/index.html?step=settlement&result=extracted|fallen
```

- **DIVE** is the only primary action. It is a link to `../hud/index.html?step=deploy`.
- **Vault & Kit** (rail item and the readiness footer) links to `../inventory/index.html?from=lobby`.
- **URL parameters** the lobby reads:
  - `?step=` accepts `hero`, `loadout`, `map`, `dive`, `settlement`, `contracts`, `sanctuary`, `market`, `merchants`.
  - `?result=` accepts `extracted` or `fallen`. It is used with `step=settlement`; any other value falls back to extracted.
  - The page writes the current step back with `history.replaceState`, wrapped in try/catch.
- **Presenter rail** at the top is prototype chrome, deliberately cool blue and mono so it never reads as game UI.
  - It has 9 steps (keys 1–9 or ←/→) and a Desktop / 844×390 touch toggle.

## Journeys

| Journey | Steps | What happens |
|---|---|---|
| A · Prepare and dive | 1 Pick a hero · 2 Check loadout · 3 Map & queue · 4 Dive | Selecting a hero swaps the weapon, mastery, carry and map locks. Selecting a slot shows its full detail. Maps and queue update the DIVE sub-label. |
| B · Settlement | 5 Extracted · 6 Fallen | Banner plus verdict, then three cards. **Return to Guildhall** commits the result: new items flagged New in the vault, lives lost, belt cleared on death, XP and contract progress, contract gold. It lands on step 2 (loadout) with a toast. |
| C · Hub navigation | 7 Contracts · 8 Sanctuary · 9 Market (+ Merchants from the rail) | One slide-over panel component. Upgrades, market buys and merchant buys change gold, the belt, the vault and the Safe Pocket live. |

## Components

| Component | Purpose |
|---|---|
| Shell, Stage, Device | Presenter row plus stage. `.device` is the `container: app` that all responsive rules query. In 844 mode it becomes a scaled 844×390 frame. |
| PresenterRail | Step chips, Prev/Next, viewport toggle. Not game UI. |
| Backdrop | Decorative full-bleed `bg/guildhall.webp` with a vignette. It is the only cropped image. |
| NavRail | Named left rail: Dive, Vault & Kit, Contracts, Sanctuary, Market, Merchants. Badges show "N new" and open-contract counts. Account block with gold at the bottom. |
| PrepareView | War-table grid with areas `heroes / ready / maps / dive`. |
| HeroPicker | Three full-art hero cards (2:3, never cropped). The selected card is taller and shows role, mastery and an XP bar. On compact it becomes a feature portrait plus three portrait chips. |
| ReadinessPanel | Status chip, checks list, gear slots, slot detail, kit row, stat strip, vault footer. |
| GearSlot | Weapon, Helmet, Chest-piece, Gloves, Boots. Each shows a rarity frame, a truncated name and lives. Tapping one opens the full text in SlotDetail. |
| RarityFrame | Tier colour **plus** silhouette (`--lb-shape-t1…t5`), so tier survives colour blindness. T5 adds an inner crimson ring. |
| TierMark | Diamond pips (one per tier) plus "T3" plus a screen-reader tier name. |
| LivesPips | Durability lives as filled or hollow diamonds plus "2/3". At 1 life or fewer it turns red. A drain animation plays on settlement. |
| SlotDetail | Full name, tier, lives and gold at risk for the selected slot (aria-live). |
| KitRow | 4-slot Tactical belt and 3-slot Safe Pocket. Open slots = Ward Shrine tier; locked slots carry a lock icon. |
| StatStrip | Gold at risk (sum of equipped value), gear score, carry. |
| VaultFooter | Shared vault count, New flags with item icons, link to Vault & Kit. |
| ExpeditionMaps / MapCard | Frontier vs High-Risk columns. A live Rift Storm countdown sits on High-Risk. Locked maps state their requirement. |
| DiveBox | Segmented queue (Solos 12 / Trios 4–5×3), Fill squad switch, squad slots, **DIVE**. |
| Segmented, Switch | Shared controls (`aria-pressed`, `role="switch"`). |
| SettlementView | Banner (1200×440, uncropped) plus verdict and stats, then three cards, then one primary action. |
| ItemRow | Frame, name, tier, tag, value. A lost item is struck through. |
| ExtractedTag | Teal "Extracted". The struck red variant means the tag was lost (Safe Pocket save on death). |
| MasteryMeter | XP bar animated with `transform: scaleX` only (old → full → new on a level-up). |
| ContractTicks | Progress per contract with tick icons and gold paid. |
| HubPanel | Slide-over dialog inside the app frame. Handles focus to Close, a Tab trap, Esc and scrim to close, and returns focus to the opener. |
| ContractRow, StationCard, ListingRow | Panel content: contract progress, the six Sanctuary stations with tier pips and Upgrade/Build, and market and merchant listings. |
| Toast | `role="status"` confirmations (return, buy, upgrade). |

## Tokens added (`--lb-*`, in `lobby/index.html`)

All of these build on `../shared/tokens.css` (`--rt-*`), which loads first and is not modified.

| Group | Tokens |
|---|---|
| Spacing | `--lb-space-1…7` = 4 / 8 / 12 / 16 / 24 / 32 / 48 |
| Radii | `--lb-radius-s/m/l` = 4 / 8 / 12 |
| Type | `--lb-fs-micro` 12, `-s` 14, `-m` 16, `-l` 20, `-xl` 28, `-display` clamp(36–56); `--lb-lh-body` 1.5 |
| Surfaces | `--lb-surface` (= `--rt-panel`), `--lb-surface-raised`, `--lb-surface-sunk`, `--lb-line`, `--lb-line-strong` (= `--rt-brass-rim`), `--lb-shadow`, `--lb-glow-amber` |
| Text | `--lb-text`, `--lb-text-dim`, `--lb-on-amber` (#1b1208, dark ink on the amber CTA) |
| State | `--lb-ok` (teal), `--lb-warn` (amber), `--lb-bad` (danger) |
| Rarity shape | `--lb-shape-t1…t5`: square, one notch, two bevels, octagon, crowned octagon. The shared file's comment mentions `--rt-rarity-shape-*`, but those tokens aren't defined there, so they live here for now. |
| Layout | `--lb-rail-w` 208px, `--lb-ready-w` |
| Motion | `--lb-dur-slow` 400ms, `--lb-ease-in` (exits). Uses `--rt-ease-out` and `--rt-dur-fast/med` for everything else. |
| Layering | `--lb-z-scrim` 20, `--lb-z-panel` 30, `--lb-z-toast` 40 |
| Presenter | `--lb-pres-*`: cool blue and mono, kept apart from the game palette on purpose |

Candidates to promote into `shared/` once the other flows exist: the rarity shapes, the lives pips, `--lb-on-amber`, the spacing and radius scales.

## What changed vs today, and why

| Today | Now | Why |
|---|---|---|
| Top nav is a row of identical small pills | Named left rail with icons, a current state, and badges ("4 new", open contracts) | Destinations differ in weight. The rail says where you are and what's waiting, and it frees the top of the backdrop. |
| Information scattered over five floating cards | One war-table: hero → readiness → expedition → dive, read left to right, top to bottom | The pre-raid decision is one sequence. The layout follows it instead of asking the eye to hop. |
| Two competing CTAs ("Dive · Sunken Vault" and "Quick Dive") | One **DIVE**. Its sub-label states map, queue and fill. | One primary action per screen. "Quick dive" is just DIVE with the last settings, which is now the default state. |
| Hero switcher is a thin text strip | Full-art hero cards with mastery and XP; the selected hero is larger | The class choice is the identity choice: 1 class = 1 hero, with a shared vault. It deserves a portrait, not a tab. |
| Tiny "T1" text tags | Shape + colour + pips + "Tn" | Tiers stay distinguishable for colour-blind players and at small sizes. |
| Durability hidden in a separate card | Lives on every slot, warnings in the checks list, gold at risk summed | What you can lose should be visible before you dive, not discovered after. |
| HANDS / FEET labels | Gloves / Boots, matching the brief's slot names | Same words as the item names. |
| 5-slot belt | 4-slot Tactical belt; Safe Pocket 1→3 tied to Ward Shrine | Matches the brief. It also shows players where the next pocket slot comes from. |
| No settlement screen | Extracted and Fallen variants with a commit-on-return back into the lobby | Closes the loop. On death, "Extracted tag lost" teaches the market rule at the moment it matters. |
| Market wall: "requires verified raider" | Panel leads with "Extracted items only" and why | Explains the rule instead of just gating it. |
| Locker, Settings pills | Locker folded into Vault & Kit. Settings left out of this exploration. | Fewer, clearer destinations. Settings belongs in a system menu, not the hub nav. |

## Responsive

- **1920×1080 and 1280×720**: the same grid. Hero art height is derived from the container (`cqh`/`cqw`), so heroes shrink before anything scrolls. The readiness column scrolls inside itself.
- **844×390 touch landscape** (and any app narrower than 960px or shorter than 520px):
  - The rail shrinks to 76px with icon plus label.
  - The table becomes a horizontal snap deck: Heroes, Readiness, Expedition.
  - DIVE moves to a bottom bar next to the queue toggle and the Fill switch.
  - Settlement cards become a snap strip.
  - Panels go full width.
  - Touch targets are at least 44px.
- Reduced motion turns animations and transitions off.

## Sample data and open questions

- All names, values, sellers, timers, the killer "Vesk Marrowhand", and the XP numbers are **sample**. The killer and market listings say so in the UI.
- Numbers to confirm with design:
  - Partial XP on death (40% here).
  - Shatter payout (45% of value).
  - Gear score formula.
  - Mastery 5 to unlock Rupture Valley.
- The DIVE and Vault & Kit links target `hud/` and `inventory/`, which are built by parallel runs.
