# Inventory / Loot: Riftcut Ledger, design 2

This is design 1 (`../../riftcut-d1/inventory/`, notes in its `DESIGN_NOTES.md`) with the same kit, components, colours, type, motion, rules model, URL params and keyboard handling. **Placement is unchanged on purpose.** Pablo's correction: follow the current game's *flow*, not its placement. The raid centre stays clear, with the coffer on the left and the satchel on the right.

Files: `index.html` 57 lines, `inventory.css` 474, `inventory.data.js` 236, `inventory.view.js` 335, `inventory.js` 442.

## What changed vs design 1

- **No centre-screen progress circle.** The 112 px search ring over the coffer is gone. Search progress is now a kit `.rc-action.rc-action--search` at the bottom centre ("Searching · Warden's coffer · 3/6"), just above the kit bar.
  - When the search completes it turns `is-done` and reads "Searched" for 1.4 s, then clears.
  - T4/T5 finds pulse the action bar instead of the ring.
  - The touch-only mini ring in the coffer status line is also gone.
- **Small world marker.** A 44 px `.rc-ring--search` with a "Coffer" / "Searched" tag still sits on the coffer in the world frame. It only shows on the coffer screen.
- **Static kit bar replica** under the raid screens (`#kitbar`, `inert`, `aria-hidden`).
  - It shows LMB, RMB, Shift, Q, E and R as `.rc-ability` with the `assets/skills` art, using the same kit as `../hud`. E is cooling (7 s).
  - The belt is 4 `.rc-tile--dark` tiles that mirror the live raid belt, so loot sent to the belt shows up there.
  - At 1280×720 the raid grid reserves a 62 px bottom band, so the kit bar sits between the left and right prompt groups without touching the coffer or satchel columns.
- **Hub top nav.** The shared `.rc-topnav` is at full width:
  - **Left:** emblem, RIFTIDE and "Sanctuary".
  - **Centre:** the tabs Dive · Vault & Kit (current) · Class · Sanctuary · Merchants · Market · Settings, with the same hrefs as the lobby.
  - **Right:** Offline, callsign, Lv 4, gold 2,450 and Friends (0).

  The Purse plate moved into the nav, and the Vault `n/100` plate stays. The kit column now starts at the banner row so the whole pack fits at 1920 under the nav.
- **Touch, 844×390.**
  - **Raid:** no kit bar, because the screen is full height. The search action bar sits in the gap in the footer, and Footsteps shrinks to its keyword beside it.
  - **Hub:** a compact top tab row with the emblem, the seven tabs at 44 px, the level and the gold. Offline, the callsign and Friends are hidden. The banner row is dropped because the current tab names the screen, and the Vault `n/100` plate moves to the footer centre.
- **No guild wording.**
  - "Esc Guildhall" became **"Esc Sanctuary"**. It links to `../lobby/index.html?step=sanctuary`, and so does `Esc` on the hub.
  - The Scale Hauberk's flavour line was rewritten to drop "the guild".
  - Comments now say "Sanctuary painting".
  - `assets/bg/guildhall.webp` is still the hub backdrop, but only as a file path.

## Kit gaps (still page CSS)

1. **`.rc-action` beats `[hidden]`.** Its `display: grid` overrides the attribute, so a hidden action bar still showed. The page adds `.inv-action[hidden] { display: none }`. The kit should ship `.rc-action[hidden] { display: none; }`.
2. **No compact `.rc-topnav` variant.**
   - At ≤1400 px wide, the kit's `1fr auto 1fr` grid makes the centred tabs collide with the right-hand cluster. The page switches to `auto 1fr auto` and uses 16 px tabs.
   - Touch needs a 46 px row: names hidden, 13 px tabs at 44 px tall.
   - Both belong in the kit as `.rc-topnav--compact`.
3. **No kit-bar component.** The ability row, belt tiles and the keycaps under them are page layout here (`.inv-kitbar`, `.inv-kb__*`), and the same layout lives separately in `../hud` (`.hud-kit`, `.hud-belt`). A shared `.rc-kitbar` would keep the replica and the real HUD identical.
4. **No `.rc-action` sting state.** The page adds `.inv-action.is-sting` for T4/T5 finds.
5. **Design 1 gaps 1–9 still apply:** badge vs seal anchor, pinned toast, carry over-zone and tick labels, reveal motion, drag states, standalone seal, ledger sheet, corner parts at small sizes, and the banner sub-line.

## Open items

- **Take all is `F`** (the game's interact key). Design 1 used `E`, which clashed with the E ability on the kit bar.
- **Belt count overlap.** At 1280 the belt replica's ×2 count sits partly under its keycap.
- **HUD not yet relaid.** The `../hud` page still has the player frame at the bottom left, so the replica kit bar here may need restyling once the d2 HUD layout lands.
- **Not checked:** real touch drag on a device.

## Verified

- **Screenshots** are in `../../../proposed/riftcut-d2-inv-*.jpg`. They show no page errors and no scroll overflow:
  - `chest-1920` (compare pinned), `chest-searching-1920`, `chest-1280`, `chest-touch` (searching)
  - `pack-1920`, `pack-refusal-1280`, `pack-touch`
  - `vault-1920`, `vault-1280`, `vault-touch`
- **Scripted pass, no console errors:**
  - The action bar counts 2/6 mid-search, then shows "Searched" and clears.
  - `F` opens the guard, and "Take what fits" works.
  - The belt replica updates.
  - Hovering shows the ledger.
  - The nav hrefs match the lobby.
  - Shift-click equip shows the gold-at-risk delta.
  - "guild" appears nowhere in the rendered text.
