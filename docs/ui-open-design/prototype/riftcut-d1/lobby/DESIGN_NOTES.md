# Riftide · Guildhall lobby + settlement: Riftcut Ledger restyle (round 3)

- **Entry:** `riftcut/lobby/index.html`. Files: `index.html` (markup + icons), `lobby.css` (page styles, `.lobby-*` only), `lobby-data.js` (sample data, GDD facts marked), `lobby-views.js` (one renderer per screen), `lobby.js` (state, events, presenter, viewport).
- **Kit:** `../shared/riftcut.css`, unmodified. Every screen follows `shared/keystone.html`: one banner + tabs, state-coloured `.rc-row` list, chits, paper `.rc-ledger`, Guildhall visible, `.rc-prompts` footer.

## Same as painted (the behaviour spec)

- Journeys A (hero → loadout → map & queue → Dive), B (Extracted / Fallen → Return to Guildhall), C (hub screens).
- `?step=hero|loadout|map|dive|settlement|contracts|sanctuary|market|merchants`, `&result=extracted|fallen`, `?vp=1920|1280|touch` (also `small`, `phone`, `?touch=1`).
- Presenter: keys 1–9 and ← → step; Esc goes back (or closes the presenter panel).
- One amber primary per screen: **Dive** on the war table, **Return to Guildhall** on settlement. Only the Dive button is `.rc-btn--primary`; hub verbs are prompts.
- Cross-links: Dive → `../hud/index.html?step=deploy`; Vault & Kit (rail, footer prompt, `V`) → `../inventory/index.html?from=lobby`; presenter → `../index.html`.
- Return to Guildhall applies the result once: haul into the vault (New badge on the rail), or on Fallen −1 life per item, last-life gear shatters to scrap gold, belt emptied, pocketed key loses its Extracted tag.

## What changed vs painted

| Painted | Riftcut | Why |
|---|---|---|
| War table: three side-by-side panels (heroes, loadout, maps) + dive box | One **War Table** screen with tabs **Delver · Loadout · Expedition**, each a list + ledger layout. Dive sits in the prompt footer on every tab. | Keeps the UI to the left ~50% and the right-hand ledger, so the hall shows (P8). One thing to read at a time. |
| Hero chips + art in a panel | Hex `.rc-medallion--lg` picks (selected = amber `--self`, others desaturated) beside a large faceted hero-art plate; ledger shows class, mastery bar, weapon, switch rule, unlock track (GDD §6.1). | Hero art large, ink-outlined like the illustration. |
| Gear slot rows | `.rc-row` + paper `.rc-tile` (tier pip, Extracted seal, lives). Title colour = state (teal ok, coral last life + `!` badge). Names never truncate. Ledger = selected item + readiness + gold at risk / vault / carry. | P3–P5. |
| Map buttons | Cut "choice cards" with the map art inside an ink frame; selected = cobalt plate. Locked map stays clickable and explains itself with a toast. | P2. |
| `?step=dive` spotlit the dive box | Expedition tab with the ledger switched to a **Dive manifest** and the Dive button pulsing. | Same intent. |
| Hub slide-overs | Full screens with their own banner: **Contracts, Sanctuary, Market, Merchants**. Esc / Back returns to the War Table and focus returns to the rail item. | Brief: keystone structure, not a slide-over. |
| Contracts = daily kill counters | Contracts grouped under the four GDD faction contacts, 2 each, original names. State: teal available ✦, coral short ✕ (e.g. a pocket-saved seal lost its tag; no Boss Sigil), brass done ✓. Rules spell out extract-required items. Rewards as chits **inside the ledger** (Merchant stock unlock, Boss key, Sanctuary relic, skin, per GDD §6.3). Prompts: Accept contract / Track / Back. | GDD: flashpoints, not grind counters. |
| Sanctuary station cards | Keystone ported 1:1 (same data, costs and copy) as a full screen with the rail. | Brief. |
| Market | Buy / Sell tabs. Buy lists Extracted items only; Sell shows your items (a pocket-saved key is coral, "can't list"), you-receive chit after 15% tax, 0/2 listing slots (Trade Post I). | GDD §6.2 numbers. |
| Merchants | Apothecary (4 GDD belt consumables; only the potion has art, the rest use line glyphs) + Armory tab (Uncommon / Magic / Rare at Mastery 5 / 10 / 15, locked rows). Belt preview next to the price chit. | GDD §6.1. |
| Settlement cards on a dark wall | Full-bleed Extracted / Fallen painting; `.rc-banner--teal` / `--coral`; one paper ledger (came home / kept / lost / gear lives with the life spent this raid hatched coral / mastery with level-up and "Rupture Valley unlocked"); stat plates on the scene; Return to Guildhall. | P1, P3, P8. |
| Device scaled with media queries | Breakpoints are **container queries** on the app, so `?vp=` renders the true layout in any window. | The presenter can show 844×390 on a desktop. |

### Touch 844×390

Icon-only rail (52×44), banner small with tabs inline, purse top-right. Two columns: list (scrolls) | ledger (scrolls) with chits / belt / queue under it. Row meta and flavour hidden. Prompts are 44 px buttons; Dive 46 px. Settlement: ledger + stacked stat plates. Scroll areas fade at the bottom while there's more to read.

## Kit gaps (built as `.lobby-*`; candidates for the kit)

1. **List group header** (`.lobby-group`): a faction label + brass hex stamp between rows of an `.rc-list`.
2. **Choice card** (`.lobby-map`): a card as a `<button>` with pressed / disabled states. Same gap as round 2.
3. **Switch** (`.lobby-switch`): Fill squad toggle. Same gap as round 2.
4. **Paper-safe helpers:** `.rc-label`, `.rc-num` and `.rc-tilecell__cap` default to light text, so inside `.rc-ledger` they vanish. Overridden locally; the kit should ship `.rc-ledger` variants.
5. **Horizontal tile cell** (`.lobby-cell`): tile + caption side by side, for the settlement grids.
6. **Compact cost chit:** the keystone's touch chit (art + number in a row) was also needed at 1280 for Sanctuary to fit six rows. Worth a `.rc-cost--row` modifier.
7. **Stamp glyph:** `.rc-ledger__stamp` only takes an image. Items without art need a line glyph (`.lobby-stampglyph`).
8. **Two-line tab** (`.lobby-tab2`): queue tabs "Trios / 4–5 squads of 3".
9. **Scroll fade** (`.is-overflow`): a ledger that scrolls looks clipped without it.
10. `[hidden]` loses to the kit's `display` on `.rc-rail__badge` (and anything flex/grid). Kit should add `[hidden] { display: none !important }`.

## Deviations / notes

- Contract rewards sit in the ledger, not under the list like keystone costs, so all eight contracts fit at 1920. At 1280 the contract list scrolls.
- Sanctuary's second tab (Scavengers) is a stub: it toasts "Scout Roost not built".
- Sample values (UI says so where shown): names, gold (2,450 to match keystone), prices, costs, contract rewards, XP curve, 45% shatter payout, killer name, raid times.
- The presenter dock is graphite/mono at the bottom centre (top-right on touch), collapsed by default, so the screenshots stay clean.
