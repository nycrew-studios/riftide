# Inventory / Loot: Riftcut Ledger, design 2

This is design 1 (`../../riftcut-d1/inventory/`, notes in its `DESIGN_NOTES.md`) with the same kit, components, colours, type, motion, rules model, URL params and keyboard handling. **Placement is unchanged on purpose.** Pablo's correction: follow the current game's *flow*, not its placement. The raid centre stays clear, with the coffer on the left and the satchel on the right.

Files: `index.html` 57 lines, `inventory.css` 570, `inventory.data.js` 236, `inventory.view.js` 335, `inventory.js` 442.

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
  - **Centre:** the tabs Dive · Vault & Kit (current) · Class · Sanctuary · Merchants · Market · Store · Settings, with the same hrefs as the lobby (Store → `../lobby/index.html?step=store`). On touch they switch to the lobby's short labels (Dive, Vault, Class, Sanctum, Traders, Market, Store, Settings); each link keeps its full name as `aria-label`.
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

## Raid density (decided)

This applies to the raid journeys only (`?from=hud`, `?from=hud&view=pack`). `render()` sets the kit's `.rc-raid` on `#stage` whenever the journey is not C, so the Vault & Kit hub (`?from=lobby`) looks the same as before. The sizes sit in container bands (≥ 821 px, 561–820 px, ≤ 560 px tall), so desktop, 1280×720 and touch never leak into each other.

**Translucency.**

| Piece | Before | After |
|---|---|---|
| Coffer rows, threat plate, toasts, refusal pin, dark kit-bar tiles | .92–.94 | .58 |
| Satchel / kit window (`.inv-sat`) | .94 | .64 (most small text, so a little more body than other chrome) |
| Ledger pane (detail + compare) | opaque paper | .86 |
| Pale item tiles | opaque | .84–.9 (empty slots .5) |
| Side veils, journey A | .86 / .62 | .55 / .36 |
| Side veils, journey B | .5 / .66 / .88 | .3 / .38 / .55 |
| Bottom veil | .85 | .6 |
| Kit-bar replica backing | .55 | .32 |

Anything you point at or focus goes to .94. Outlines stay solid.

**Size.**

| Size | 1920 before → after | 1280 before → after | Touch before → after |
|---|---|---|---|
| Coffer column | clamp(380, 26vw, 500) → clamp(320, 21vw, 410) | 380 → 336 | unchanged split |
| Satchel column (A) | clamp(440, 31vw, 600) → clamp(380, 25vw, 490) | 440 → 386 | unchanged split |
| Satchel column (B, pack) | clamp(460, 36vw, 660) → clamp(400, 28vw, 540) | 460 → 400 | unchanged split |
| Coffer row height / tile / title | 74 / 60 / 23 → 60 / 48 / 19 | 62 / 50 / 20 → 54 / 42 / 17 | 50 / 42 (tap, kept) |
| Take all | 64 (28 px label) → 52 (23) | 54 (24) → 46 (20) | 44 (kept) |
| Worn tiles / belt + pocket tiles / pack tiles | 72 / 72 / 50 → 58 / 56 / 41 | 64 / 58 / 50 → 54 / 50 / 42 | 48 / 48 / 46 (tap, kept) |
| Satchel padding / title / portrait | 16·20 / 24 / 48 → 12·16 / 20 / 40 | 14·18 / 24 → 12·15 / 20 | 8·10 / 18 / 34 → 7·9 / 16 / 30 |
| Banner height / title | 64 / 40 → 52 / 32 | 56 / 28 → 48 / 24 | 38 / 22 → 34 / 20 |
| Prompt footer | 21 → 18 | 19 → 16 | 17 (tap, kept) |
| Kit-bar replica (ability / ult / belt) | 60 / 70 / 54 → 48 / 56 / 43 | 40 / 46 / 38 → 34 / 40 / 32 | hidden |
| Search action bar | 440 → 360 | 330 → 290 | 250 → 226 |
| Ledger pane | 350 → 300 | 350 → 300 | sheet unchanged |
| Bottom band (1280) | – | 62 → 54 | – |

At 1280 the coffer stays at 336 px, not 320. At 320 the mythic-find sting wrapped and the row meta clipped. The sting (15 px) and the row meta (13 px) shrank a little instead.

**Checked** (`check.cjs`: 24 raid inventory views, 8 states × 3 viewports): 0 text nodes under 12 px and 0 touch controls under 44 px.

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
