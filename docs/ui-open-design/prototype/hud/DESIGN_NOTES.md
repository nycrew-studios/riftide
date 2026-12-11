# Riftide in-raid HUD: design notes

Entry: `hud/index.html`. It is vanilla HTML/CSS/JS with no build step. It links `../shared/tokens.css` first and builds on the `--rt-*` tokens.

## Direction: "Torch-ink rim HUD"

The HUD only uses the edges of the screen; the middle of the play space is never covered.

- **Bottom-left:** the player frame.
- **Bottom-centre:** the kit bar and belt.
- **Top-left:** squad frames and a First Raid Brief that you can fold away.
- **Top-right:** the raid clock, extraction state, minimap and kill feed.

**Colour roles:**
- Brass marks frames and edges.
- Amber is you.
- Teal is allies and every channel.
- Red is enemies, refusals and low HP.

Relationship is also shown by shape, so it reads without colour:
- You: a notched disc.
- Allies: plain discs.
- Enemies: diamonds.
- Pings each get their own glyph.

**Type:**
- Cormorant SC for names and big moments (Extracted, Fallen, Downed).
- Alegreya Sans for labels.
- JetBrains Mono with tabular figures for every number.

## Presenter chrome (not game UI)

The prototype controls are a graphite bar in a monospace font, above the stage. They are deliberately not in the game's palette.

- **Step rail:** steps 1–9 in three groups (A, B and C). Use Prev, Next and Replay, number keys 1–9, or ← →.
- **Viewport toggle:** 1920×1080 · 1280×720 · 844×390 touch.
- **URL:** supports `?step=` (`deploy`, `play`, `refusal`, `attack`, `drink`, `ping`, `downed`, `extract`, `fallen`) and `?vp=` (`small` or `touch`).

## Cross-links

| From | To |
|---|---|
| Lobby DIVE | `hud/index.html?step=deploy` |
| Tab (focus in the game, or on nothing), F at the chest, the "Search vault chest" prompt, Tab Pack hint, touch Pack button | `../inventory/index.html?from=hud` |
| Inventory close | `hud/index.html?step=play` (the inventory run handles this link) |
| Extracted → Continue | `../lobby/index.html?step=settlement&result=extracted` |
| Death recap → Continue | `../lobby/index.html?step=settlement&result=fallen` |

## Components (each marked `/* Component: Name */` in the source)

| Component | Role |
|---|---|
| PresenterBar, Viewport | Prototype chrome. Scales the fixed-size stage to fit the window. |
| WorldMock, Actor | Slate floor, rooms and torches. Actor discs where shape shows relationship. |
| ChannelRing | **One** world-space ring for drink, revive, extract and search. Shows who is channelling, the action and the seconds left. If interrupted, it turns red and the label is replaced by the reason. The bleed-out timer uses the same ring in red, draining down. |
| PingWheel, PingMarker | G (or the touch Ping button) opens a 4-way wheel: Enemy, Loot, Go here, Danger. Each has its own colour and glyph. A marker drops in the world and on the minimap. Markers expire after 8 s. |
| EdgeArrow | Sits on the screen edge, pointing from the player toward an off-screen attacker (red) or an ally's off-screen ping (teal). Shows a name and distance, and pulses on each hit. |
| HeartbeatVignette, HitFlash | Below 35 % HP the red edge vignette and the HP bar beat, and a "Critical" tag appears. Each hit flashes once. |
| PlayerFrame, VitalBar, RegenChip | Portrait and name, HP number (tabular figures), HP bar with 10 % notches, stamina bar. While healing, a striped teal ghost segment shows the incoming heal, and a regen chip shows "+350" and a countdown. |
| SquadFrames | Two allies, each with portrait, class, HP and state (Coming, Reviving you, Pinged, Retrying). |
| BriefCard | The First Raid Brief. Shown in full on the deploy veil, then folds into a top-left corner card that you can collapse; it auto-collapses after 9 s. It never sits top-centre. On touch it stays folded unless you open it. |
| RaidClock, ExtractStrip | Time left and haul. During extraction, a strip below the clock shows the charge state ("loud, can be heard within 40 m"), then the group-circle count. |
| Minimap | Shows rooms (unexplored rooms dashed), squad and pings. **It never shows extraction markers.** |
| KillFeed | Last 4 entries, coloured by who was involved (ally, rival or monster), plus system lines such as "Rift tear opened nearby". |
| KitBar | LMB (3-hit chain pips), RMB, Shift, then Q and E, then R (ultimate, brighter rim). Each has a cooldown sweep, a countdown, a ready flash and a tooltip with name and cooldown. |
| TacticalBelt | 4 slots: keycap, item stack count, and a radial fill while drinking. Empty slots are dashed. |
| RefusalFeedback | The slot flashes red and shakes, and a short, specific reason appears right next to that control. Examples: "Already at full health", "Whirling Blade ready in 6.2 s", "Empty slot — fill it from your Pack (Tab)", "Can't act while downed". |
| InteractPrompt, TouchContextAction | The F prompt sits in the world over the chest or Rift tear. On touch it becomes a large brass button next to the thumb arc. |
| DownedPanel | Title, bleed-out seconds, Call for help (C) and give up (hold X for 1.2 s, with a fill showing progress). It says "Paused" while an ally is reviving you. |
| DeployVeil | Map art, squad, countdown, all five brief tiles, and a Drop now button. |
| OutcomeModal (Extracted / Fallen) | Extracted: haul, time, kills, gear lives kept, and items now tagged Extracted. Fallen: killer and finishing blow, damage by source, items lost versus kept in the Safe Pocket. Each ends with Continue. |
| TouchControls | Virtual stick (bottom-left, draggable). A 76 px attack button with RMB, Shift, Q, E and R on a thumb arc (48 px each). 44 px belt slots, Pack and Ping buttons. |
| TierTag | Rarity shown as colour, the text "T1–T5" and a pip count, so it reads without colour. |

## Tokens added (in `index.html`, on top of `--rt-*`)

- **Surfaces:** `--hud-ink`, `--hud-ink-solid`, `--hud-ink-deep`, `--hud-hairline`, `--hud-hairline-hi`, `--hud-text`, `--hud-text-dim`
- **Vitals:** `--hud-hp`, `--hud-hp-hi`, `--hud-hp-track`, `--hud-hp-ghost`, `--hud-hp-ghost-2`, `--hud-stamina`, `--hud-critical`
- **Relationships:** `--hud-self`, `--hud-ally`, `--hud-enemy`, `--hud-channel`, `--hud-loot`
- **Feedback:** `--hud-cd-veil`, `--hud-refuse-bg`, `--hud-refuse-glow`
- **World mock:** `--hud-floor-0`, `--hud-floor-1`, `--hud-floor-line`, `--hud-wall`, `--hud-room`
- **Spacing and radius:** `--sp-1…7` (4/8 rhythm), `--r-xs/s/m`
- **Type scale:** `--fs-micro … --fs-3xl`, overridden on `.stage` for each viewport
- **Motion:** `--dur-flash`, `--dur-exit`, `--dur-heal` (5 s), `--dur-beat`, `--ease-in`; the shared tokens supply `--rt-ease-out` and `--rt-dur-*`
- **Layers:** `--z-world … --z-veil`, a named stacking scale instead of arbitrary z-index values
- **Per-viewport sizes:** `--gut`, `--kit`, `--slot`, `--map`, `--portrait`, `--frame-w`, `--mate-w`, `--mate-pt`, `--actor`, `--chan`, `--wheel`, `--bar-h`
- **Presenter only:** `--pr-*`

`shared/tokens.css` is unchanged.

## What changed vs today's HUD, and why

| Today | Now | Why |
|---|---|---|
| Ability bar reads Q W E R | Reads LMB · RMB · Shift · Q · E · R, with a chain-pip counter on LMB | Matches the real kit in the game design doc. W isn't bound to anything. |
| Belt shows 5 slots | Shows 4 | The game design doc and the pack drawer both say 4. |
| Ability names under the icons ("Leaping Strike"…) | Keycap below each icon; the name is in a hover/focus tooltip | Names took up space in the busiest strip. The art and keycap are enough once learned. |
| First Raid Brief and the mode banner stack top-centre for about 60 s | Brief appears on the deploy veil, then folds into a top-left corner card you can collapse | The top-centre area is part of the play space. |
| "Rift 1/2/3 · 14 m · SEALED" markers float in the world | Removed. Extraction is found by a pulsing world beacon and a "loud" strip; the minimap never marks it | The game design doc says extraction portals are found by beacon and sound, not markers. |
| A single drink icon; HP jumps | Radial fill on the belt slot plus a channel ring, then a ghost segment the bar fills toward over 5 s, and a regen chip with a countdown | Heal over time is readable and you can see it was committed. |
| Refusals were silent or a generic banner | Red flash and shake on the exact slot, with the specific reason beside it | Required by the gameplay-feel review. |
| No damage direction; low HP had no special state | Edge arrows toward attackers; a heartbeat state below 35 % | From the gameplay-feel review. |
| Each channel looked different, or had no ring | One shared ChannelRing shows who is channelling and why it was interrupted | Everyone nearby can read revive, extract, search and drink the same way. |
| Every top-right chip (SLAIN/RIVALS/HAUL/TIME, MOBA/FOW/CAM/GEAR/MENU) had the same weight | Only time left and haul remain in the raid HUD; debug and camera toggles are gone | Those toggles are developer controls, not player UI. |
| Mobile: the desktop bar shrunk down and clipped | A touch layout: stick, thumb arc, 44 px belt, Pack and Ping buttons, and a folded brief | Thumb reach and tap-target size. |
| No downed or recap UI | Bleed-out ring, call for help, hold-to-give-up, revive with an interrupt reason, and a death recap that separates lost from kept | New loop requirements. |

## Assumptions and open questions

- **Sample data.** Squad names (Sera, Odile), rivals (Kestrel), kill-feed lines, haul, damage numbers and item lists are all sample data.
- **Durability on death.** The recap shows "lives 3/3 → 2/3" on gear dropped on your body. That is my reading of "lose 1 only on death"; confirm against the game design doc.
- **Number keys.** The prototype uses 1–9 to drive the step rail. Belt slots are labelled 1–4 (their in-game bindings), but in this prototype you trigger them by click or tap.
- **Tab conflict.** Tab opens the Pack when focus is in the game or on nothing. Shift+Tab and the presenter controls keep normal keyboard navigation. A real game would capture Tab outright.
- **Missing art.** No belt art exists for flares, smoke or stims, so slots 2–4 show the empty state instead of invented icons. LMB uses `items/sword.webp` because there is no light-chain skill icon.
- **Extraction timing.** The 60 s Rift charge is compressed ×10 for the demo. The 5 s group channel runs in real time.
- **Text size.** HUD labels go down to 12 px on desktop and 11 px on touch, below the 16 px body-text baseline. That is normal for a game overlay; everything still has contrast of 4.5:1 or better against the ink panels.
