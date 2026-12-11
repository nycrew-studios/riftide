# Riftide in-raid HUD, painted: design notes

Entry: `painted/hud/index.html`. It is vanilla HTML/CSS/JS with no build step.

- **Load order:** `../../shared/tokens.css`, then Google Fonts, then `../shared/paint.css`, as set out in KIT_NOTES.
- **Page styles:** page-only rules use the `--hud-*` / `.hud-*` prefix and sit in the page `<style>`.
- **Untouched files:** nothing under `painted/shared/`, the v1 folders or `context/` was modified.

## Direction

This is the v1 "torch-ink rim HUD" restyled in painted rift-ink.

- **Same layout:** edges only, same regions, same steps, same behaviour.
- **Backdrop:** the real in-engine frame replaces the drawn slate grid.
- **Chrome:** bronze facets with ink outlines.
- **Colour:** stays quiet until something happens.
  - An ember burst when an ability is ready.
  - Coral on a hit or a refusal.
  - Emerald for a heal or an ally.
  - Teal for the Rift.

**Backdrops**

| Viewport | Frame |
|---|---|
| 1920×1080 | `context/style/raid-clean-sunken_vault-1920.jpg` |
| 1280×720 and 844×390 touch | the `-844` variant, as requested |

- The presenter bar has a **Map frame** toggle (and `?map=citadel`) that swaps in Citadel Grounds as the alternate.
- World markers are pinned to anchors measured on each frame: player, ally, chest, Rift tear and Drowned Thrall.
- At 1280×720 the anchors are converted through the same cover crop the image uses, so the markers stay on the painted actors.

## Kept from v1 (UX unchanged)

- **Steps and URL:** `?step=deploy|play|refusal|attack|drink|ping|downed|extract|fallen` and `?vp=small|touch`.
- **Presenter controls:** step rail, Prev/Replay/Next, keys 1–9 and ← →.
- **Game controls:**
  - Kit keys LMB · RMB · Shift · Q · E · R, plus G for ping, F for the context action, C to call for help, and hold X to give up.
  - Click the world for LMB; right-click for RMB.
  - The touch stick is draggable.
- **Same behaviour in every step:**
  - The brief folds into a top-left corner card.
  - Refusals are specific and appear beside the control.
  - One shared channel ring.
  - Off-screen damage arrows and a heartbeat state below 35 % HP.
  - Heal over time, shown as a ghost segment.
  - The ping wheel and markers.
  - Downed, with a revive that gets interrupted.
  - The extraction charge followed by a 5 s group channel.
  - The Extracted card and the death recap.
- **Cross-links:**
  - `../index.html`: launcher, from the presenter bar.
  - `../inventory/index.html?from=hud`: opened by I or Tab (with focus in the game), F at the chest, the "Search vault chest" prompt, the Satchel hint, the touch Satchel button and the presenter link.
  - `../lobby/index.html?step=settlement&result=extracted|fallen`: Continue on the outcome cards.

## Fixed vs v1

| v1 problem | Now |
|---|---|
| HUD clipped at the bottom at 1280×720 and 844×390 | Clipping is fixed in two places. **The stage:** it is scaled from the viewport's real inner size (padding subtracted, `ResizeObserver` on wrap), so the whole frame always fits. **The edges:** every bottom cluster is budgeted against the stage edge (`--hud-gut-y`). That covers keycap overhang (the kit's 12 px margin), belt keycaps, and the touch thumb arc (a 240×220 box anchored to the corner). At 1280 the player frame (284 px) ends before the kit bar starts, so the two never overlap. |
| Deploy veil scrim showed the map through it | The scrim is `rgba(8,10,16,.90)`, darkening to `.97` at the edges, so it is always ≥ 85 % opaque. Brief tiles sit on quiet panels on top. |
| Belt | Exactly 4 slots, keycaps 1–4. Empty slots use the kit's dashed `.is-empty`. |
| Extraction strip said "rivals within 40 m" | It now says "Loud — can be heard up to 180 m" (GDD). The screen-reader announcement says the same. |
| Minimap | Rooms (unexplored rooms dashed), squad and pings only. Nothing about extraction is ever drawn on it; the Rift tear is found by a world beacon and the loud strip. |

## Kit pieces used

| HUD part | Kit piece |
|---|---|
| Player frame | `.pk-frame--medallion.pk-frame--lg.pk-frame--self`, `.pk-title--plain` name, and an HP `.pk-bar` (`--v`, `--trail`, `--ghost`, `--n:10`, `.is-critical`) |
| Stamina | `.pk-bar--stamina` |
| Critical and regen chips | `.pk-tag--danger`, `.pk-tag--ally` |
| Squad frames | `.pk-frame--medallion.pk-frame--ally` and `.pk-bar--sm`. Status (Coming, Reviving you, Pinged, Retrying) is a `.pk-tag--ally`. |
| Kit bar | `.pk-ability` (and `--ult` for R), `__art`, `__cd` sweep driven by `--pk-cd`, `__time`, `.pk-key`. `.is-cooling` while on cooldown; when it ends, `.is-ready` plus `.pk-fx-embers.is-on`. |
| Tactical belt | `.pk-slotcell` containing `.pk-slot--sm` (tier pip, count) and a `.pk-key` |
| Channel ring | `.pk-ring` with the KIT_NOTES polygons. Drinking is `--drink` (amber), reviving `--revive` (emerald), extracting `--extract` (teal) and bleed-out `--bleed` (coral). Interrupts use `.is-interrupted` + `.pk-anim-shake`. |
| Refusals | A compact `.pk-toast--refusal` beside the control. The slot gets `.is-refused` + `.pk-anim-shake`. |
| Panels | Brief, raid clock, minimap, veil tiles and outcome stats use `.pk-panel--quiet`. The extraction strip uses `.pk-panel--rift`, the downed panel `.pk-panel--danger`, and the outcome cards `.pk-panel--raised` + `.pk-anim-slam`. |
| Buttons | Hints, the F prompt and the ping wheel use `.pk-btn--secondary.pk-btn--sm`. Drop now is `.pk-btn--primary.pk-btn--lg`, Continue is `.pk-btn--primary`, give up is `.pk-btn--danger`. Touch Satchel and Ping are `.pk-btn--icon`. |
| Titles | `.pk-title` for "The Sunken Vault" (brush paints in), `--rift` for "Extracted", `--coral` for "Fallen" and "Downed". |
| Outcome item lists | `.pk-slot--row` with pip, Extracted rosette (or `__seal--none`), lives and count. Tags are `.pk-tag--extracted`, `--lost` and `--danger`. |
| Damage by source | `.pk-bar--enemy.pk-bar--sm`. Monster damage uses a muted fill. |
| Text over the world | `.pk-halo` / `--pk-text-halo` |

## Page-specific pieces (`.hud-*`)

All of these are built from kit tokens:

- **World overlays:**
  - Nameplates (ally disc, enemy diamond, plus a name).
  - Ping pins (diamond facet, glyph, stem).
  - Edge arrows (chevron plus a `.pk-tag`).
  - The group circle and the Rift beacon.
  - Floating damage numbers.
  - The heartbeat vignette and hit flash.
- **Controls:**
  - The kill feed: ink-fade rows with halo text.
  - The LMB chain pips.
  - Ability tooltips.
  - The faceted ping-wheel backdrop.
  - The octagonal virtual stick with a bronze hex knob.

## Kit gaps found

The next kit revision could add these:

1. **`.pk-ability` has no refused state.** The page adds `.hud-refused` (coral frame and inner glow). Suggest `.pk-ability.is-refused`, to match `.pk-slot.is-refused`.
2. **Ring label above.** A world-space ring sits above the character, so its label has to hang above it too. The page overrides `.pk-ring__label` inside `.hud-ringpin`. Suggest a `.pk-ring--label-top` modifier.
3. **No ring for loot search.** Search has no variant; `--extract` (teal) is the closest. Decide whether search should get its own colour.
4. **Compact toast.** Refusals beside a control need a single-line `pk-toast`; the page shrinks the padding and icon itself. Suggest `.pk-toast--compact`.
5. **Damage-source bars.** These are built from `.pk-bar--sm` with the label in sentence case. A `.pk-bar--stat` variant, with a non-uppercase label, would make that explicit.
6. **No progress fill for the belt slot.** The radial drinking fill is a page child (`.hud-slot-fill`) inside `.pk-slot__well`. Suggest `.pk-slot__progress` with `--p`.
7. **HP colour.** The kit's HP bar is emerald, turning coral when critical. v1 used red HP. I kept the kit default, so coral stays for danger and the critical state is easier to see.

## Assumptions and open points

- **Links ahead of other runs.** `../index.html`, `../inventory/` and `../lobby/` resolve inside `painted/`, as the brief specified. They will work once the painted launcher, inventory and lobby runs land. Until then they 404; the v1 equivalents sit one folder higher.
- **Sample data.** Names, numbers, kill-feed lines, damage values and item lists are sample data carried over from v1. The ×10 time compression of the 60 s charge is a demo device.
- **Markers on a still frame.** The backdrop is a still frame, so actors don't move. During extraction the group channel happens at the Rift tear anchor rather than walking the squad there. Revive rings sit over Sera's character.
- **Satchel key.** I opens the satchel, as the brief says ("I/Tab"). Tab still works when focus is in the game.
- **Motion.** Ring pop, ping drop, edge pulse, heartbeat, beacon, feed slide-in, slam-in cards and the brush title all run only under `prefers-reduced-motion: no-preference`. With reduced motion the end states show at once; HP and cooldown values still update.
- **Type.** Every label is 12 px or larger at every viewport, including 844×390 touch (v1 went down to 11 px). Every touch target is 44 px or larger: stick 116, attack 76, arc abilities 48, belt 48, Satchel and Ping 48, context action 48.
- **Not tested.** I did not open the page in a browser, take screenshots or test the clicks.
