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
| Drinking | Amber ring on the player | `rc-action--drink` "Drinking · Healing Potion". The belt tile's radial fill, the HP ghost and the regen tag are kept. |
| Searching a chest | None (F jumped straight to the satchel) | `rc-action--search` "Searching · Vault chest", 1.2 s, then the loot window opens. A small brass "Searching" tag sits over the chest. New step **`?step=search`** stops at "Chest open · F to loot" instead of leaving the page. |
| Downed / bleeding out | Coral panel + coral ring on the player | `rc-action--downed` "Downed · bleeding out", draining over 30 s. **Call for help (C)** and **Hold to give up (X)** sit on its hint row. While a revive runs it reads "bleed-out paused" and the fill dims. |
| Being revived | Emerald ring on Sera | `rc-action--revive` "Being revived · by Sera", stacked above the downed bar. On interrupt it turns coral and shakes ("Interrupted · Sera was hit"), then retries. A small "Reviving you" tag sits over Sera (desktop only; on touch the squad row already says it). |
| Rift tear charging | Teal strip top-right | `rc-action--extract` "Rift tear charging · loud, heard up to 180 m" (60 s, compressed to 6 s). |
| 5 s group channel | Teal ring at the portal | `rc-action--extract` "Extracting · squad 3/3 in the circle", with the hint "Everyone within 3 m · stepping out resets it". The faceted 3 m ground circle and the beacon stay as world markers. |
| Deploy countdown | 12-facet ring | "dropping in **N** s" in the banner sub, plus a number chip on **Drop now**. The banner sub is hidden on touch, so there only the button counts. |
| Refusals | Pinned above the control | Same. While an action bar is showing, the toast lifts above it (`refuse()` measures `#actions`). Example: drink, then click Belt 1 again. |

## Steps and params

Steps (11): deploy, play, refusal, attack, drink, **search** (new), ping, downed, extract, **extracted** (new: the success card on its own, the same as the end of extract), fallen. `?vp=small|touch` (and `?touch`), `?map=citadel`, `&bare=1`, the map toggle, keys 1–9 and ← →, and every cross-link (`../inventory/…?from=hud[&view=pack]`, `../lobby/…?step=settlement&result=extracted|fallen`, `../index.html`) are unchanged. The F prompt is now a button that starts the search; it is no longer a direct link.

## Files

`index.html` 270 lines · `hud.css` 490 · `hud.js` 601 · `hud.data.js` 97. To keep `hud.js` near 600, the outcome-list builders and the virtual-stick binding moved to `hud.data.js`.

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
