# Riftcut lobby, design 2: layout notes

Same kit, colours, type and motion as design 1 (`../../riftcut-d1/lobby/`). This round changes the layout and the copy.

## Layout changes vs design 1

- **The top nav replaces the left rail.** Kit `.rc-topnav` runs across every hub tab. Brand on the left (emblem, RIFTIDE, "Sanctuary"). Tabs in the middle: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Settings. On the right: Offline, callsign, Lv, gold and Friends (0). Gold moved here from the purse plate. Tab hrefs: `index.html?step=hero`, `../inventory/index.html?from=lobby`, `?step=class|sanctuary|merchants|market|settings`.
- **Under the nav, every tab is design 1's frame:** one shard banner and its tabs, a list on the left, the paper ledger on the right, chits/aux under the list and the prompt footer. The Sanctuary scene shows through in the middle.
- **Dive tab = the War Table, with the flow made obvious.** Numbered step chips (**1 Party → 2 Map → 3 Dive**) sit beside the banner, joined by teal seams. Finished steps get a check. Each chip has a sub-line with the current pick.
  - *Party* (`?step=hero`): hero picks, hero art and the hero ledger. Under them: queue (Solos/Trios), the Fill squad switch, three squad slots (you · slot 2 bot ally · slot 3 open/fills), and a strip of worn-kit tiles with **Check kit**.
  - *Kit check* (`?step=loadout`): still Party. Worn-gear rows, belt + Safe Pocket and the item ledger with readiness. `Esc` goes back to party.
  - *Map* (`?step=map`): design 1's map cards and map ledger, plus offline sandbox bot allies (0–3) and rivals (0/2/4/6).
  - *Dive* (`?step=dive`): recap rows (Party, Kit, Map, Contracts), each jumping back to its step. The dive manifest ledger sits on the right, and Dive pulses.
  - The amber **Dive** (→ `../hud/index.html?step=deploy`) sits in the footer on every Dive step. It is the only amber button.
- **Contracts** (`?step=contracts`) open from the `C Contracts` prompt or the Contracts recap row. The Dive tab stays current. Same list, ledger and reward chits as design 1. `Esc` goes back to Dive.
- **Class tab (new)** (`?step=class`): the three classes as rows showing Mastery n/20. The ledger shows the XP bar, the fixed abilities, the GDD §6.1 unlock track (Lv 5/10/15/20) and **Make active**. Under the list is a passive & stat tree placeholder: two branches per class named from the GDD §3.4 examples, with locked nodes and no values. It is tagged "Planned · not in this round".
- **Settings (stub)**: five locked rows and a ledger saying what each holds. It is marked "not in this round".
- **Locker** is not in the bar; it was dropped per the brief correction.
- **Settlement** keeps design 1's full-bleed moment with no nav. **Return to Sanctuary** lands on the Party kit check.
- **Touch 844×390:** the nav becomes a compact row with icons + short labels (Dive, Vault, Class, Sanctum, Traders, Market, Settings). It scrolls sideways with snap, every target is ≥44 px, and the end shows only gold and Friends. Step chips keep their numbers and names. Party hides the squad slots (the queue and fill switch stay). Map stacks the two bot rows. Class collapses the tree to its "planned" tag.
- **No guild wording** anywhere in copy, titles or alt text. The `guildhall.webp` filename is only referenced in CSS.
- **Steps:** 12 presenter steps (keys 1–9 cover the first nine): hero, loadout, map, dive, extracted, fallen, contracts, sanctuary, market, merchants, class, settings. `&result=` and `?vp=1920|1280|touch` work as before.

## Kit gaps (page-level for now, candidates for the kit)

- **Numbered step chips** (`.lobby-step`, `.lobby-steps__link`): a step variant of `.rc-tab` with a hex number, a done-check and a sub-line.
- **Switch** (`.lobby-switch`), **choice cards** (`.lobby-map`) and **segmented number pickers** (`.lobby-seg`): carried over from design 1, still not in the kit.
- **Squad slot** (`.lobby-slot`): a medallion + caption pair. The kit has no captioned medallion.
- **Locked tree node + link** (`.lobby-branch`): uses `.rc-tile.is-locked`, but the kit has no node-connector seam.
- **Paper-aware dim text**: `.rc-label` / `.rc-tilecell__cap` on paper still need the page override (same as design 1).
- **Nav at 1280 / touch**: `.rc-topnav` has no compact mode. The page overrides grid columns, tab padding and short labels (`.lobby-nav__short`). A `.rc-topnav--compact` would help.

## Not done

- Online party/invite flow (Friends only shows a toast). The Locker tab was dropped. Quick Dive was not carried over.
