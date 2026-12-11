# Riftide · Guildhall lobby + settlement: painted rift-ink restyle

- **Entry point:** `painted/lobby/index.html`. The launcher for the whole painted set is `painted/index.html`.
- **Stack:** vanilla HTML/CSS/JS, no build step.
- **Stylesheets:** links `../../shared/tokens.css`, then `../shared/paint.css`. Page styles use the `--lobby-*` / `.lobby-*` prefix only.
- **Sources:** each component is marked `/* Component: Name */`.

## What stayed the same as v1

- **Flows:** the war-table loop and all three journeys are unchanged.
  - Journey A: hero, loadout, map and queue, then Dive.
  - Journey B: Extracted or Fallen settlement, committed by **Return to Guildhall**.
  - Journey C: hub slide-overs.
- **Parameters:** every v1 value still works.
  - `?step=` accepts `hero`, `loadout`, `map`, `dive`, `settlement`, `contracts`, `sanctuary`, `market`, `merchants`.
  - `&result=` accepts `extracted` or `fallen`.
- **Presenter controls:** steps 1–9, ← and →, and Esc to close a panel. Focus is trapped inside a panel and returns to the control that opened it.
- **Cross-links:**
  - **Dive** goes to `../hud/index.html?step=deploy`.
  - **Vault & Kit** (the rail item and the readiness footer) goes to `../inventory/index.html?from=lobby`.
  - **← Painted set** in the presenter bar goes to `../index.html`.
- **One primary action:** the screen still has exactly one, the amber **Dive**. On settlement it is **Return to Guildhall** instead.

## What changed vs v1

| v1 | Painted | Why |
|---|---|---|
| Flat `rgba` cards with hairline borders | Every column, card, map and station is a `.pk-panel` facet: chamfered bronze frame, ink outline, brushed slate fill | Art direction rules 1–3 |
| The hero art was a full card; at 1280×720 the portrait could ride up over the heading | The hero panel is a grid in normal flow: head, then art (`minmax(0, 1fr)`, `object-fit: contain`), then info, then medallions. The art can only shrink into its own row, so it can't overlap the heading. | **Fix requested.** |
| Gear tiles with truncated names (`od-truncate`) | Gear is a list of `.pk-slot--row` buttons. Names wrap, and the meta line shows tier, slot, lives, the Extracted tag and gold at risk. | **Fix requested:** gear names never truncate |
| Custom rarity frame, tier mark and lives pips | Kit ItemSlot anatomy: tier pip top-left, Extracted seal top-right (dashed when not Extracted, because this is the hub), lives bottom-left, count bottom-right. There is no text over the art. | One rarity language everywhere |
| Square hero chips | `.pk-frame--medallion` portraits. The selected hero is `--self` (amber), with mastery as a badge. Squad slots use medallions too: you `--self`, the bot ally `--ally`, and an open slot as a dashed hex. | Rule 7 |
| Pill nav | `.pk-rail-item` with a painted plate. The current view gets the bronze plate and an amber icon; an open panel gets the teal plate (`aria-expanded`). At compact size the items use the `--compact` layout. | Rule 4 |
| Segmented queue control | `.pk-tabs` / `.pk-tab` (`.is-current` plus `aria-pressed`). Fill squad is a painted slanted switch. | Same affordance, kit look |
| Plain h1 and h2 | `.pk-title` with a brush stroke. The verdict is `--rift` (Extracted) or `--coral` (Fallen), and the stroke paints in with `pk-anim-brush`. | Rule 5 |
| Text toast | `.pk-toast--success` with `pk-anim-slide` and `.is-leaving` | Kit component |
| Sanctuary said "Vault: 240 shared slots" and showed invented numbers (tax 15 %, repair tiers, Rift Storm scouting) | See the Sanctuary row below this table. | **GDD fix requested** |
| Vault count showed `12/240` | It shows `12/100`, derived from the Vault tier | GDD |
| Merchants used the potion art for Stims and Smoke, and offered an Armory "repair" | All four GDD belt consumables are listed: Healing potion, Stim tonic, Vision flare, Smoke vial. Only the potion has art; the other three show a line glyph inside the slot. Repair is gone: the GDD gives Armory Bench "better gold scrap return", not repairs. | No invented art, no invented rules |
| Safe Pocket was empty, with no rule text | It holds a sample key. The panel states the rule: keys, valuables, consumables and quest items, no weapons or armour, and the Extracted tag is lost on a death save. | GDD |
| Viewports: Desktop or 844 only | Fit, 1920×1080, 1280×720 or 844×390 touch. Fixed sizes are scaled to fit the stage; `?vp=1920\|1280\|small\|touch` is also read. | Lets you check 1280×720 directly |

**Sanctuary now matches the GDD:**
- **Vault:** 60 → 100 → 150 → 220 slots, four tiers.
- **Ward Shrine:** Safe Pocket 1 → 3 slots.
- **Armory Bench, Trade Post, Apothecary, Scout Roost:** their GDD effects are written out in words. Numbers they don't have yet appear as **"value TBD"** with a **Placeholder values** tag.
- **Costs:** marked as sample.

### 844×390 touch

- **Trigger:** the compact layout applies to any `app` container narrower than 960 px or shorter than 560 px. The 844 viewport also adds `.pk-touch`.
- **Rail:** 84 px wide, with 72×60 items (icon above label, badge in the corner). Brand and account are hidden, and gold moves into the dive bar.
- **War-table:** becomes a horizontal snap deck of three panels: Heroes, Loadout, Expedition. Each panel scrolls inside itself.
- **Dive bar:** a single bottom row with queue tabs, Fill switch, gold and Dive (52 px).
- **Settlement:** the cards become a snap strip.
- **Hub panel:** goes full width.
- **Targets:** at least 44 px everywhere, including rail items, gear rows (68 px), map cards (72 px), tabs, switch, hero picks, panel buttons and the close button.

### Motion

- **Kit animations used:**
  - **Hub panel:** slides in with `pk-anim-slide` and out with `pk-anim-exit` (200 ms).
  - **Settlement:** cards use `pk-anim-slam`; item rows use `pk-anim-reveal` with a `--i` stagger.
  - **Verdict title:** the brush stroke paints in.
- **Mastery bar:** animates `--v` through the kit bar's `transform: scaleX`. On a level-up it fills to full, resets, then fills to the new value.
- **Reduced motion:** all of it is gated by the kit's `prefers-reduced-motion` handling, and the mastery bar jumps straight to the final value.

## Kit pieces used

| Kit | Where |
|---|---|
| `.pk-panel` (default, `--raised`, `--quiet`, `--rift`, `--danger`) | Columns, dive box, hub slide-over, map cards (a panel used as a `<button>`), station cards, Market gate, verdict, settlement cards |
| `.pk-title` (`--sm`, `--lg`, `--rift`, `--coral`) + `.pk-anim-brush` | Every heading; the verdict |
| `.pk-eyebrow`, `.pk-num`, `.pk-divider` | Headers, every number, the vault footer |
| `.pk-btn--primary --lg --block` | Dive; Return to Guildhall |
| `.pk-btn--secondary --sm` / `--icon` | Open Vault & Kit, Buy, Upgrade/Build, the panel close button |
| `.pk-frame--medallion` (`--self`, `--ally`, `__badge`) | Hero picks, squad |
| `.pk-slot--row` | Gear, haul, kept vs lost, market listings, merchant stock |
| `.pk-slot--sm` + `.pk-slotcell` + `.pk-key` / `__cap` | Tactical belt 1–4; Safe Pocket (open, locked, filled) |
| `.pk-pip`, `.pk-lives` (`--last`), `.pk-slot__seal` (`--none`) | Inside every slot well |
| `.pk-tag` (`--new`, `--extracted`, `--lost`, `--danger`, `--ally`, `--muted`) | Status, badges, map flags, placeholder flags |
| `.pk-bar--sm --stamina` | Mastery XP, contract progress |
| `.pk-tabs` / `.pk-tab` | Queue (Solos / Trios) |
| `.pk-rail-item` | Nav rail |
| `.pk-toast--success` | Return, buy and upgrade confirmations |
| `.pk-touch` | 844×390 mode |

Page-only pieces (`.lobby-*`):
- Presenter bar: deliberately cool graphite and mono, so it never reads as game UI.
- Backdrop vignette.
- Hero art row.
- Fill switch.
- Station tier diamonds (`.lobby-pips`).
- The open-squad hex.
- Map card layout.
- Contract rows.

## Kit gaps found

1. **No switch / toggle.** Fill squad needed one, so I built `.lobby-switch` (slanted track, diamond knob). It is a candidate for `.pk-switch`.
2. **No progress-pip row for non-rarity tiers.** Station tiers needed a plain row of filled and empty diamonds. `.pk-pip` is rarity-shaped and tier-coloured, so it would mislead here. Candidate: `.pk-pips`.
3. **No "card as button" pattern.** Map cards are `.pk-panel.pk-panel--raised` on a `<button>`, with a page-level `aria-pressed` frame swap to `--pk-paint-amber`. This works, but a `.pk-panel--choice` modifier with built-in hover, pressed and disabled states would stop each page re-deriving them.
4. **Two-line tab content.** `.pk-tab` assumes one line. The queue tabs override it to a column so they can show "Trios / 4–5 squads of 3".
5. **No compact container query.** `.pk-rail-item--compact` is a class, but the lobby switches layout with a container query, so it copies those rules inside the query. A `@container`-friendly variant, or documenting the copy, would help.
6. **Glyph-in-slot.** Items without art (Stim, Flare, Smoke) need a centred line icon inside `.pk-slot__well`. I added `.lobby-glyph`; it should become `.pk-slot__glyph`.
7. **Scrolling inside a panel.** A `.pk-panel` must not be the scroll container, or its painted pseudo-layers scroll away with the content. I used a head plus an inner `.lobby-scroll`. KIT_NOTES should say this.

## Sample data and open questions

- **Sample values.** All of these are sample:
  - names, gold, item values and timers
  - the killer "Vesk Marrowhand"
  - the XP curve, partial XP on death (40 %) and shatter payout (45 %)
  - the gear-score formula and carry bands
  - contract names and rewards
  - Sanctuary costs and the Mastery 5 unlock for Rupture Valley

  The UI says so where they appear.
- **Sanctuary values still needed from design:**
  - Armory Bench scrap-return rates
  - Trade Post listing slots and tax
  - Apothecary discount
  - Scout Roost scavenger output
  - tier counts for those four stations (shown as 3, labelled placeholder)
- **Cross-link targets from other runs.** `painted/hud/` and `painted/inventory/` were built by their own runs and now exist. The launcher assumes the HUD keeps v1's `?step=` and `?vp=small|touch` parameters, and the inventory keeps `?from=hud|lobby` and `&view=pack`.
