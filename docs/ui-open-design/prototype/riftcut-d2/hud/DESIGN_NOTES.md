# Riftide in-raid HUD, Riftcut Ledger design 2: notes

Entry: `riftcut-d2/hud/index.html` (+ `hud.css`, `hud.js`, `hud.data.js`). It is design 1's HUD (`../../riftcut-d1/hud/`, see its DESIGN_NOTES) with the changes below. It uses kit v1.1 (`../shared/riftcut.css`).

## Layout vs design 1

**The placements are unchanged.** This follows Pablo's correction that design 2 copies the current game's *flow*, not its HUD corners. Squad and the folded brief stay top-left, the player frame bottom-left, the clock + haul, minimap and kill feed top-right, the kit + 4-slot belt bottom-centre, and the G Ping / Tab Satchel hints bottom-right. Touch keeps design 1's stick, thumb arc and belt.

Only three things changed:

1. **Action bar.** `#actions` (`.rc-actions.hud-actions`) sits directly above the kit bar, centred. It grows upward, 22 px above the tallest plate. It is 480 px wide at 1920, 430 px at 1280 and 320 px on touch (where it sits above the belt, between the stick and the thumb arc). Each running action is one `.rc-action`, newest on top.
2. **No centre or player rings.** The `.rc-ring` channel pins (on the player, on Sera and at the portal), the coral Downed panel, the top-right extraction strip and the deploy countdown ring are all gone.
3. **No guild wording.** The deploy caption had "guild field orders". It now says "field orders". A grep for `guild` returns nothing.

## Where each action shows now

| Action | Design 1 | Design 2 |
|---|---|---|
| Drinking | Amber ring on the player | `rc-action--drink` "Drinking · Healing Potion", **0.75 s** (SPEC-0002), hint "Walking at 50 % · a hit, attack or dodge cancels it". A hit, an ability or a dodge during it turns the bar coral: **"Drink cancelled · potion kept"** (the belt count does not drop). After the commit: 300 HP over 5 s, shown by the HP ghost and the regen tag; hits do not stop the regen, and drinking again restarts it at the larger of what is left or a fresh dose. The belt tile's radial fill is kept. |
| Searching a chest | None (F jumped straight to the satchel) | `rc-action--search` "Searching · Vault chest", 1.2 s, then the loot window opens. A small brass "Searching" tag sits over the chest. New step **`?step=search`** stops at "Chest open · F to loot" instead of leaving the page. |
| Downed / bleeding out | Coral panel + coral ring on the player | `rc-action--downed` "Downed · bleeding out", draining over 30 s. **Hold G · Call for help** (0.5 s hold) and **Hold F · Give up** (1.2 s hold) sit on its hint row (SPEC-0001 §3.1). While downed, G never opens the ping wheel and the G Ping hint / touch Ping button dim. While a revive runs it reads "bleed-out paused" and the fill dims. |
| Being revived | Emerald ring on Sera | `rc-action--revive` "Being revived · by Sera", stacked above the downed bar. On interrupt it turns coral, shakes and names the cause (SPEC-0001 §3.2): "Interrupted · **Hit** · Sera took a hit" in the step; "Moved" and "Out of reach" use the same bar (`REVIVE_CAUSE` in `hud.data.js`). Then it retries. SPEC-0001's world-space revive ring under the pair is a world marker and is not drawn as a HUD ring. A small "Reviving you" tag sits over Sera (desktop only; on touch the squad row already says it). |
| Rift tear charging | Teal strip top-right | `rc-action--extract` "Rift tear charging · loud, heard up to 180 m" (60 s, compressed to 6 s). |
| 5 s group channel | Teal ring at the portal | `rc-action--extract` "Extracting · squad 3/3 in the circle", with the hint "Everyone within 3 m · stepping out resets it". The faceted 3 m ground circle and the beacon stay as world markers. |
| Deploy countdown | 12-facet ring | "dropping in **N** s" in the banner sub, plus a number chip on **Drop now**. The banner sub is hidden on touch, so there only the button counts. |
| Refusals | Pinned above the control | Same. While an action bar is showing, the toast lifts above it (`refuse()` measures `#actions`). Example: drink, then click Belt 1 again. |

## Spec alignment (SPEC-0001 downed/revive, SPEC-0002 heal over time)

- **Drink:** `DRINK = { ms: 750, heal: 300, regenMs: 5000 }` in `hud.data.js` (was 1600 ms and 350 HP). The `drink` step now drinks, takes a hit at ~0.35 s ("Drink cancelled · potion kept", still ×3), then drinks again and commits.
- **Downed keys:** G = call for help, F = give up (were C and X), both as holds on the keyboard, the pointer, or Space/Enter on the focused button. The `downed` step holds G at 2.2 s. `say()` reads "Hold G to call for help, hold F to give up".
- All progress stays in the action bar above the kit; no centre or HUD rings were added.

## Steps and params

Steps (11): deploy, play, refusal, attack, drink, **search** (new), ping, downed, extract, **extracted** (new: the success card on its own, the same as the end of extract), fallen. `?vp=small|touch` (and `?touch`), `?map=citadel`, `&bare=1`, the map toggle, keys 1–9 and ← →, and every cross-link (`../inventory/…?from=hud[&view=pack]`, `../lobby/…?step=settlement&result=extracted|fallen`, `../index.html`) are unchanged. The F prompt is now a button that starts the search; it is no longer a direct link.

## Raid density (decided)

Pablo: the raid chrome should be smaller and see-through, so a squad walking past or something moving behind a panel still shows. Placements, steps, params, interactions and the clear centre are unchanged. The deploy veil, Extracted card and Fallen recap are full-screen moments and are left exactly as they were (same pixels at 1920).

**Translucency.** `.stage` carries the kit's `.rc-raid` scope (`riftcut.css` §22d). Panels, plates, rows, toasts and dark belt tiles use `--rc-raid-a` .58; the brief's paper uses `--rc-raid-a-read` .86; anything you point at or focus goes to .94. Outlines stay solid and text gets an ink halo.

| Piece | Before | After |
|---|---|---|
| Clock + haul plate, F prompt, refusal toast, belt tiles | .94 | .58 |
| Minimap panel / its map backdrop / rooms | solid / opaque / opaque | .45 / .4 / .8 |
| Kill-feed slips | .92 | .58 |
| First raid brief (paper) | opaque | .86 |
| Action bar (`.rc-action`) | .96 | .78 (.8 downed) |
| Touch stick pad | .7 | .42 |

The modals opt back out in `hud.css` (solid kit fills, old gutters), so `.rc-raid` on the stage root never reaches them.

**Size.** No `transform: scale`; every text node stays ≥ 12 px.

| Var / size | 1920 before → after | 1280 before → after | Touch before → after |
|---|---|---|---|
| `--hud-gut` / `--hud-gut-y` | 32 / 30 → 24 / 22 | 20 / 20 → 16 / 16 | 12 / 10 → 10 / 9 |
| `--hud-ab` / `--hud-ult` (abilities) | 72 / 88 → 58 / 70 | 56 / 68 → 48 / 58 | 48 / 48 (tap targets, kept) |
| `--hud-belt` | 60 → 48 | 50 → 42 | 46 (tap target, kept) |
| `--hud-medal` (player portrait) | 104 → 80 | 72 → 60 | 46 → 42 |
| `--hud-frame-w` (player frame) | 440 → 350 | 282 → 240 | 250 → 226 |
| `--hud-mate-w` (squad + brief width) | 300 → 240 | 250 → 212 | 206 → 186 |
| `--hud-mate-pt` (squad portrait) | 52 → 42 | 42 → 36 | 34 → 30 |
| `--hud-map` (minimap) | 232 → 184 | 168 → 142 | 84 → 80 |
| `--hud-act-w` (action bar) | 480 → 390 | 430 → 360 | 320 → 296 |
| HP bar height | 24 → 20 | 20 → 17 | 16 → 14 |
| Player name / clock digits | 30 / 28 → 24 / 22 | 22 / 22 → 19 / 19 | – / 18 → 16 |
| Brief title / row / row head | 21 / 13 / 15 → 18 / 12 / 13 | 18 / 12 / 14 → 16 / 12 / 13 | 15 → 14 |
| Action label / time / icon | 20 / 22 / 36 → 17 / 18 / 29 | → 15 / 16 / 25 | 16 / 17 / 26 → 14 / 15 / 22 |
| Feed row / prompts (G Ping, Tab Satchel) | 14 / 21 → 13 / 17 | 14 / 18 → 12 / 15 | hidden |

Touch keeps every control at ≥ 44 px (abilities 48, attack 76, belt 46, stick 116, the satchel and ping buttons, the brief toggle, Call for help and Give up). Only portraits, bars, the map, the clock and padding shrank there.

**Checked** (`check.cjs` in the session scratchpad: 24 HUD views, 8 steps × 3 viewports): 0 text nodes under 12 px. One touch target is under 44 px: the world "F Search vault chest" plate (138 × 23). It was the same before this pass. On touch the 46 px Search button does the same job.

## Files

`index.html` 270 lines · `hud.css` 534 · `hud.js` 596 · `hud.data.js` 125. To keep `hud.js` under 600, the outcome-list builders, the virtual-stick binding, the kill feed, the presenter rail, the drink/downed constants and the downed hint markup live in `hud.data.js`.

## Kit gaps (riftcut.css v1.1, not edited)

1. **The `.rc-action` done state has no tick.** `.is-done` only recolours the bar. The page swaps the time for "✓" and drops the hint.
2. **No paused state** for `--downed` while being revived. The page adds `.is-paused` (pulse off, fill at 50 %).
3. **`.rc-action__label` clips with an ellipsis,** so long `__what` text is cut at 320 px (touch). Suggest letting `__what` wrap to a second line in `--sm`.
4. **No interactive hint row.** `__hint` is built for text, so the buttons use the page's `.hud-act .rc-btn` sizing and the `.hud-hold` hold-fill. Suggest `.rc-action__hint .rc-btn` defaults.
5. **No world-tag component** (a small tag pinned over an actor). The page uses `.hud-wtag` around `.rc-tag`.
6. **`.rc-ring` is now unused in the HUD.** Its KIT_NOTES entry still lists `--extract/--revive` channel modifiers. The design 2 rule 7 says world markers only, so the modifiers could be dropped or marked as legacy.

## Known and open

- **Ping wheel:** it still opens around the player, in the middle of the screen, as in design 1. It is a momentary choice menu (only while G is held), not a progress circle. Flag it if Pablo wants it moved too.
- **Touch, downed + revived:** the two stacked bars plus the 44 px buttons reach about y = 180 of 390. They stay below Sera and clear of the stick and the arc.
- **Inherited from design 1:** at 1280 the folded brief tab sits over the Drowned Thrall nameplate.
