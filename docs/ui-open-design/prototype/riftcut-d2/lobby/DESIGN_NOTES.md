# Riftcut lobby, design 2: layout notes

Same kit, colours, type and motion as design 1 (`../../riftcut-d1/lobby/`). This round changes the layout and the copy.

## Layout changes vs design 1

- **The top nav replaces the left rail.** Kit `.rc-topnav` runs across every hub tab. Brand on the left (emblem, RIFTIDE, "Sanctuary"). Tabs in the middle: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings. On the right: Offline, callsign, Lv, gold and Friends (0). Gold moved here from the purse plate. Tab hrefs: `index.html?step=hero`, `../inventory/index.html?from=lobby`, `?step=class|sanctuary|merchants|market|store|settings`. At 1280 the Offline tag drops out of the end group so the eight tabs fit on one line.
- **Under the nav, every tab is design 1's frame:** one shard banner and its tabs, a list on the left, the paper ledger on the right, chits/aux under the list and the prompt footer. The Sanctuary scene shows through in the middle.
- **Dive tab = the War Table, with the flow made obvious.** Numbered step chips (**1 Party → 2 Map → 3 Dive**) sit beside the banner, joined by teal seams. Finished steps get a check. Each chip has a sub-line with the current pick.
  - *Party* (`?step=hero`): hero picks, hero art and the hero ledger. Under them: queue (Solos/Trios), the Fill squad switch, three squad slots (you · slot 2 bot ally · slot 3 open/fills), and a strip of worn-kit tiles with **Check kit**.
  - *Kit check* (`?step=loadout`): still Party. Worn-gear rows, belt + Safe Pocket and the item ledger with readiness. `Esc` goes back to party.
  - *Map* (`?step=map`): design 1's map cards and map ledger, plus offline sandbox bot allies (0–3) and rivals (0/2/4/6).
  - *Dive* (`?step=dive`): recap rows (Party, Kit, Map, Contracts), each jumping back to its step. The dive manifest ledger sits on the right, and Dive pulses.
  - The amber **Dive** (→ `../hud/index.html?step=deploy`) sits in the footer on every Dive step. It is the only amber button.
- **Contracts** (`?step=contracts`) open from the `C Contracts` prompt or the Contracts recap row. The Dive tab stays current. Same list, ledger and reward chits as design 1. `Esc` goes back to Dive.
- **Class tab** (`?step=class`, `lobby-class.js`): the three classes as rows showing Mastery n/20 and the equipped skin. The ledger shows the XP bar, the fixed abilities, the equipped skin, the GDD §6.1 unlock track (Lv 5/10/15/20) and **Make active**. Under the list (where the passive-tree placeholder was; the tree is gone from the UI) sit the **skins** of the selected hero: six portrait tiles, each washed in the skin's palette with a two-colour swatch. Owned skins are toggle buttons (`aria-pressed`, one equipped per hero, ✓ badge); clicking one equips it and toasts "looks only, zero stats". Locked skins carry a lock badge and say how to get them: **In the Store** (click → the Store, that skin selected), **Class Lv 20 mastery · earn only**, **Season prestige · earn only** (click → a toast, never a shop). Names, titles, rarities and palettes are copied from `web/src/meta/skinsCatalog.ts` (4 per class); the mastery and prestige skins are sample names, because the catalog has none yet.
- **Store tab (new)** (`?step=store`, GDD §8.2 Cosmetic Shop): the Merchants/Market pattern. Tabs **Hero skins** (12: per class the two shop skins, the owned artisan skin and the Lv 20 mastery skin, grouped under a class header) and **Weapon skins & VFX** (5 samples). Row title colour is the state: teal = for sale, brass = owned ("Owned · equip in Class"), locked = "Earn in game". The paper ledger previews the skin on the hero art (colour-blend tint + swatches), lists Look / Stats (none) / Get it, and owned hero skins get an **Owned · equip in Class** button. Under the list: a price chit and the no-P2W line. **Price:** the GDD gives none, so every price is a placeholder chip "— · price TBD", never gold (the catalog's `unlockGold` is not used: GDD §8.2 never sells for gold). **Buy** (Enter) just marks the item owned and toasts; Enter on an owned hero skin jumps to Class with that hero selected. Mastery and prestige skins are never for sale.
- **Settings (stub)**: five locked rows and a ledger saying what each holds. It is marked "not in this round".
- **Locker** is not in the bar; it was dropped per the brief correction.
- **Settlement** keeps design 1's full-bleed moment with no nav. **Return to Sanctuary** lands on the Party kit check.
- **Touch 844×390:** the nav becomes a compact row with icons + short labels (Dive, Vault, Class, Sanctum, Traders, Market, Store, Settings). It scrolls sideways with snap, every target is ≥44 px, and the end shows only gold and Friends. Step chips keep their numbers and names. Party hides the squad slots (the queue and fill switch stay). Map stacks the two bot rows. Class keeps the six skin tiles (46 px, captions dropped; "Equipped: …" above them, names in `aria-label`). Store keeps the list + ledger with a smaller preview; the price chit and the no-P2W line sit under the ledger.
- **No guild wording** anywhere in copy, titles or alt text. The `guildhall.webp` filename is only referenced in CSS.
- **Steps:** 13 presenter steps (keys 1–9 cover the first nine): hero, loadout, map, dive, extracted, fallen, contracts, sanctuary, market, merchants, store, class, settings. `&result=` and `?vp=1920|1280|touch` work as before.

## Kit gaps (page-level for now, candidates for the kit)

- **Numbered step chips** (`.lobby-step`, `.lobby-steps__link`): a step variant of `.rc-tab` with a hex number, a done-check and a sub-line.
- **Switch** (`.lobby-switch`), **choice cards** (`.lobby-map`) and **segmented number pickers** (`.lobby-seg`): carried over from design 1, still not in the kit.
- **Squad slot** (`.lobby-slot`): a medallion + caption pair. The kit has no captioned medallion.
- **Skin tile** (`.lobby-skintile` + `.lobby-skin__tint` / `__sw`): a portrait `.rc-tile` washed with a palette and a swatch pair. The kit has no cosmetic/swatch tile.
- **Premium price chit** (`.lobby-premium`): `.rc-cost` with a tag glyph instead of the gold coin. The kit's chit assumes gold or a valuable.
- **Paper-aware dim text**: `.rc-label` / `.rc-tilecell__cap` on paper still need the page override (same as design 1).
- **Nav at 1280 / touch**: `.rc-topnav` has no compact mode. The page overrides grid columns, tab padding and short labels (`.lobby-nav__short`). A `.rc-topnav--compact` would help.

## Not done

- Online party/invite flow (Friends only shows a toast). The Locker tab was dropped. Quick Dive was not carried over.
