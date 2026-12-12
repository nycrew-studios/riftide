# Riftide · painted rift-ink kit v1.0: KIT_NOTES

This is the stable contract for the next runs that build on the kit.

- **Files:**
  - `painted/shared/paint.css` is the kit.
  - `painted/shared/kit.html` is the living style sheet, shown over real in-engine frames.
  - `painted/shared/KIT_NOTES.md` is this file.
- **Stack:** vanilla CSS, no build step. Every frame, texture and brush stroke is CSS or an inline SVG data URI. There are no raster frame images.
- **Stability:** class names, modifiers and the custom properties marked **API** below are stable for v1. Anything else in `paint.css` is internal and may change.

## 1. Setup

```html
<link rel="stylesheet" href="../../shared/tokens.css">   <!-- v1 --rt-* tokens first -->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alegreya+Sans:wght@400;500;700;800&family=Cormorant+SC:wght@600;700&family=JetBrains+Mono:wght@500;700;800&display=swap">
<link rel="stylesheet" href="../shared/paint.css">        <!-- from painted/<flow>/index.html -->
```

- Keep the OD layout primitives block (`.od-*`) as the first rule set in your page `<style>`. The kit uses `.od-icon` for glyphs: `<svg class="od-icon"><use href="#i-…"/></svg>`, sized by `--od-icon-size`. Components set a sensible `--od-icon-size` themselves.
- Put your own tokens in your page under your own prefix, not `--pk-*`.
- **Backdrops.**
  - In the HUD and the raid satchel, use the real frames in `context/style/raid-clean-*.jpg` as the backdrop (`object-fit: cover` is allowed: it's decorative).
  - Text that sits directly on the frame gets `.pk-halo`.

### How every painted surface is built (the "facet")

These all share one recipe: `.pk-panel`, `.pk-btn`, `.pk-slot`, `.pk-ability`, `.pk-toast`, `.pk-tab`, `.pk-rail-item`, `.pk-tag` and `.pk-key`.

- **`::before`** is the ink outline plus the frame paint, clipped to a chamfered polygon. The straight edges are an inset box-shadow; the chamfers are four gradient layers.
- **`::after`** is the textured fill, inset by `--pk-fw` and clipped to the matching inner polygon. Its layers are a wash plus dry-brush streaks plus the fill paint, with a warm top bevel and an ink seam.
- **Content is not clipped**, so focus outlines, keycaps and badges can overhang.
- **Don't use `::before` / `::after` on these elements yourself.** Add a child element instead.

The element needs `position: relative` (the kit sets it). These per-instance knobs are **API**:

| Custom property | Meaning | Default |
|---|---|---|
| `--pk-cut-a` / `-b` / `-c` / `-d` | Chamfer at top-left / top-right / bottom-right / bottom-left (px) | Per component |
| `--pk-fw` | Frame width | 2–4 px |
| `--pk-ink-w` | Ink outline width | 2 px |
| `--pk-frame` | Frame paint (any background image) | `--pk-paint-bronze` |
| `--pk-fill` | Fill paint | `--pk-fill-slate` |
| `--pk-fill-extra` | Optional top layer on the fill (glow, notch, hatch) | transparent |

## 2. Tokens (`--pk-*`, on top of `--rt-*`)

### Palette (mood board)

| Token | Value | Role | Contrast as text on `--pk-slate-1` |
|---|---|---|---|
| `--pk-slate-0` | `#0b0d14` | Obsidian Slate, deep ground | n/a |
| `--pk-slate-1` | `#131724` | Card | n/a |
| `--pk-slate-2` | `#1c2233` | Raised / lit edge of a fill | n/a |
| `--pk-slate-3` | `#2a3247` | Quiet frame | n/a |
| `--pk-slate` | `#4b5875` | Slate accent | 2.4:1 (**not for text**) |
| `--pk-ink` | `#06070b` | Ink outlines | n/a |
| `--pk-bronze` | `#c99844` | Tarnished Bronze: frames, trim | 6.8:1 |
| `--pk-gold` | `#d4a656` | Numerals, eyebrows (`--pk-text-bronze`) | 7.4:1 |
| `--pk-bronze-hi` / `-mid` / `-deep` / `-shadow` | `#f0cf86` / `#8f6a2c` / `#4a3414` / `#24190a` | Bevel and rim light | n/a |
| `--pk-coral` (`-deep`) | `#ff745c` | Rupture Coral: danger, enemies, refusals | 6.4:1 |
| `--pk-emerald` (`-deep`) | `#4ec28c` | Huntress Emerald: ally, safe, heal | 7.9:1 |
| `--pk-indigo` (`-deep`) | `#7d8eff` | Arcane Indigo: arcane, ward/shield | 5.9:1 |
| `--pk-amber` (`-hi`, `-deep`) | `--rt-amber` `#f3af65` | Amber torch: you, primary action | 9.6:1 |
| `--pk-teal` (`-hi`, `-deep`) | `--rt-teal` `#41d4d1` | Rift teal: Rift tears, channels, Extracted | 9.3:1 |
| `--pk-text` | `--rt-parchment` `#f4ead6` | Body text | 15:1 |
| `--pk-text-dim` | `--rt-parchment-dim` `#b4a995` | Secondary text | 7.6:1 |
| `--pk-on-amber` | `#1b1208` | Text on amber fills | ≥ 6.5:1 on the darkest amber stop |
| `--pk-text-halo` | Text-shadow stack | Ink stroke for text on the game frame | n/a |

### Rarity

- **Tier colours:** `--pk-t1…t5` alias `--rt-t1…t5`, and `--pk-t5-accent` aliases `--rt-t5-accent`.
- **Usage:** set `data-tier="1…5"` on any element. Descendants get these **API** properties:
  - `--pk-tc`: the tier colour
  - `--pk-pip-shape`: one of `circle` ● T1, `triangle` ▲ T2, `diamond` ◆ T3, `hex` ⬢ T4, `star` ★ T5
- **Shape tokens:** `--pk-shape-circle|triangle|diamond|hex|star|hex-portrait|shield|rosette`.
- **Tier 3 colour:** T3 stays the v1 blue (`--rt-t3`) for "one language everywhere". Arcane Indigo is used for arcane/ward UI, not for T3 loot.

### Type

| Token | Value |
|---|---|
| `--pk-font-display` | Cormorant SC (carved display) |
| `--pk-font-ui` | Alegreya Sans (labels, body) |
| `--pk-font-num` | JetBrains Mono (every number) |
| `--pk-fs-label` | 12 px. This is the floor: nothing smaller. |
| `--pk-fs-s` / `-m` / `-l` / `-xl` | 14 / 16 / 20 / 28 px |
| `--pk-fs-title` | clamp(28–40 px) |
| `--pk-fs-hero` | clamp(44–72 px) |

### Spacing, geometry and motion

- **Spacing:** `--pk-space-1…7` = 4 / 8 / 12 / 16 / 24 / 32 / 48.
- **Geometry:**
  - `--pk-hit` 44 px (minimum touch target)
  - `--pk-slot-size` 72 px
  - `--pk-ability-size` 64 px (60 px on coarse pointers)
- **Motion durations:**
  - `--pk-dur-fast` 150 ms
  - `--pk-dur-med` 240 ms
  - `--pk-dur-slam` 320 ms
  - `--pk-dur-fx` 400 ms
  - `--pk-dur-exit` 200 ms
- **Easings:** `--pk-ease-out`, `--pk-ease-in` (exits), `--pk-ease-overshoot`.
- **Filters:**
  - `--pk-ink-outline`: a 4-way drop-shadow ink stroke for clipped silhouettes
  - `--pk-lift`: a soft drop shadow

### Paint recipes (usable as `--pk-frame` / `--pk-fill`)

- **Frames:** `--pk-paint-bronze | -quiet | -coral | -teal | -emerald | -amber`.
- **Fills:** `--pk-fill-slate | -raised | -amber | -coral | -teal`.
- **Textures:**
  - `--pk-tex-wash`: large warm tonal patches
  - `--pk-tex-streak`: horizontal dry-brush streaks
  - `--pk-tex-grain`: pigment grain on metal
  - `--pk-tex-hatch`: locked hatching
  - `--pk-brush-stroke`: mask
  - `--pk-splash`: mask

## 3. Components

### `.pk-title`: carved display title with a brush-stroke underline

```html
<h2 class="pk-title">Contracts</h2>
```

- **Modifiers:**
  - `--sm`
  - `--lg`
  - `--coral`, `--rift`, `--emerald`: stroke colour
  - `--plain`: no stroke
  - `.pk-anim-brush`: the stroke paints in
- **Override knob:** `--pk-stroke` (gradient).
- **Related type helpers:**
  - `.pk-eyebrow`: 12 px, 800 weight, tracked, bronze
  - `.pk-label`
  - `.pk-num`: mono, tabular, nowrap
  - `.pk-halo`
  - `.pk-divider`: a painted stroke used instead of hairlines

### `.pk-panel`: painted container

```html
<section class="pk-panel">
  <header class="pk-panel__head"><h2 class="pk-title pk-title--sm">Kit</h2>…</header>
  <div class="pk-panel__body">…</div>
</section>
```

- **Modifiers:**
  - `--raised`: panel on a panel, compare card, slide-over
  - `--quiet`: thin ink-slate frame for the edges-only HUD
  - `--danger`: coral
  - `--rift`: teal
  - `--flush`: no padding
- **Knob:** `--pk-pad`.

### `.pk-btn`: faceted button

```html
<a class="pk-btn pk-btn--primary pk-btn--lg" href="…">
  <span class="pk-btn__label">Dive</span>
  <span class="pk-btn__sub">Sunken Vault · Trios · fill on</span>
</a>
<button class="pk-btn pk-btn--secondary" type="button"><span class="pk-btn__row"><svg class="od-icon">…</svg><span>Open vault</span></span></button>
```

- **Variants:**
  - `--primary`: amber fill, ink text. Use one per screen.
  - `--secondary`: slate fill, bronze frame.
  - `--danger`: coral frame, deep red fill.
- **Sizes:**
  - `--lg`: 64 px; the label becomes display type
  - default: 48 px
  - `--sm`: 40 px, or 44 px under `.pk-touch` / coarse pointers
  - `--icon`: 48×48, needs an `aria-label`
  - `--block`: full width
- **States:**
  - hover: lift plus brighter frame; pointer devices only
  - `:active`: press plus inner shadow
  - `:focus-visible`: 2 px bronze-hi outline
  - `:disabled` / `[aria-disabled="true"]`: desaturated, dim text
- **Doc-only forcing classes:** `.is-hover`, `.is-pressed`, `.is-focus`.

### `.pk-frame.pk-frame--medallion`: hero / squad portrait

```html
<span class="pk-frame pk-frame--medallion pk-frame--lg pk-frame--self">
  <img src="../../assets/heroes/sword_portrait.webp" width="192" height="192" alt="Swordmaster, you">
  <span class="pk-frame__badge">5</span>
</span>
```

- **Shape:** `--medallion` (hex, the default) or `--shield`.
- **Size:** `--sm` 48, default 72, `--lg` 112. Override with `--pk-size`.
- **Relationship:** `--self` (amber), `--ally` (emerald), `--enemy` (coral), `--down` (coral frame, desaturated portrait).
- **Don't rely on colour alone:** always pair relationship with a text label or an accessible name.
- **Badge:** `.pk-frame__badge` holds the level or a status glyph.
- **Image:** portraits are square, 192×192. The hex is the frame silhouette, so the image is masked, not re-cropped.

### `.pk-slot`: ItemSlot (painted v1 anatomy)

```html
<button class="pk-slot" data-tier="3" type="button" aria-pressed="false"
        aria-label="Marrow shard, T3 Magic, Extracted, 2 of 3 lives, 2 in stack">
  <span class="pk-slot__well">
    <img class="pk-slot__art" src="../../assets/items/gem.webp" width="160" height="160" alt="">
    <span class="pk-pip pk-slot__pip"></span>                       <!-- TL: tier pip -->
    <span class="pk-slot__seal"></span>                             <!-- TR: Extracted rosette -->
    <span class="pk-lives pk-slot__lives"><i></i><i></i><i class="is-lost"></i></span>  <!-- BL -->
    <span class="pk-slot__count">×2</span>                          <!-- BR -->
  </span>
</button>
```

**Anatomy rule: no text over the art, ever.** Leave out any part that doesn't apply.

- `__seal--none` is the dashed ring for "not extracted". Show it in the hub only.
- `.pk-lives--last` turns the remaining lives coral. Use it on the last life.
- `__lock` holds a lock glyph for locked slots.
- `__key` is a keycap that overhangs the bottom, for the belt.

**Tiers (`data-tier`)** change both frame weight and silhouette. Without `data-tier` the slot reads as T1.

| Tier | Frame | Silhouette | Extras |
|---|---|---|---|
| T1 | 2 px | Square-ish | |
| T2 | 3 px | One notch | |
| T3 | 3 px | Two bevels | Inner ring |
| T4 | 4 px | Octagon | Double ring |
| T5 | 4 px | Big octagon | Crimson inner ring and gold glow |

**Sizes:** `--sm` 56 px (belt; 48 px under `.pk-touch`), default 72 px, `--lg` 96 px (weapon). Override with `--pk-slot`.

**States:**

| State | How to set it | Look |
|---|---|---|
| Selected | `aria-pressed="true"` or `.is-selected` | Amber inner ring |
| New | `.is-new` | Amber notch on the top edge |
| Valid drop target | `.is-target` | Teal frame and glow |
| Refused | `.is-refused` | Coral frame. Pair it with `.pk-anim-shake` and a `.pk-toast--refusal` that says why. |
| Empty | `.is-empty` | |
| Open pocket slot | `.is-empty.is-open` | Teal |
| Locked | `.is-locked` | Hatched, add `__lock` |
| Dragging | `.is-dragging` | 40% opacity |

Hover lifts the slot and scales the art, on pointer devices only.

**Row variant** (coffer, touch lists, vault list):

```html
<button class="pk-slot pk-slot--row" data-tier="4" type="button">
  <span class="pk-slot__well">…same anatomy…</span>
  <span class="pk-slot__text">
    <span class="pk-slot__name">Bellwarden shield</span>            <!-- wraps, never truncates -->
    <span class="pk-slot__meta"><span class="pk-slot__tier">T4 Rare</span><span>Armour · off-hand</span><span class="pk-tag pk-tag--extracted">Extracted</span></span>
  </span>
  <span class="pk-slot__value"><span>1,650g</span><small>4.2 kg</small></span>
</button>
```

- Knob: `--pk-row-well` (56 px).

**SlotCell** puts a caption under a slot, never on it:

```html
<span class="pk-slotcell">
  <span class="pk-slot pk-slot--sm" …></span>
  <span class="pk-key">1</span>   <!-- or <span class="pk-slotcell__cap">Helmet</span> -->
</span>
```

### `.pk-pip`, `.pk-lives`, `.pk-key`

- **`.pk-pip`:**
  - Usage: `<span class="pk-pip" data-tier="4" role="img" aria-label="T4 Rare"></span>`.
  - The shape and colour come from `data-tier` on it or on an ancestor.
  - Modifier: `--lg` (20 px). Knob: `--pk-pip-size`.
- **`.pk-lives`:**
  - Usage: `<span class="pk-lives" role="img" aria-label="2 of 3 lives"><i></i><i></i><i class="is-lost"></i></span>`.
  - Modifiers: `--last` (coral), `--lg`.
- **`.pk-key`:**
  - A keycap such as `LMB`, `RMB`, `Shift`, `Q`, `E`, `R`, `1`–`4`, `Tab`.
  - 12 px mono, not a touch target. Hide keycaps on touch layouts.

### `.pk-ability`: kit slot

```html
<button class="pk-ability" type="button" aria-label="Whirling Blade (Q), ready" style="--pk-cd:0">
  <span class="pk-ability__fx pk-fx-embers"></span>     <!-- ready burst layer -->
  <img class="pk-ability__art" src="../../assets/skills/whirling_blade.webp" width="192" height="192" alt="">
  <span class="pk-ability__cd"></span>                    <!-- cooldown sweep -->
  <span class="pk-ability__time"></span>                  <!-- seconds left, or empty -->
  <span class="pk-key">Q</span>
</button>
```

- **API knobs:**
  - `--pk-cd`: 0 = ready, 1 = full cooldown remaining. Drive it from JS every frame; it is a registered `@property`.
  - `--pk-size` (default `--pk-ability-size`).
- **States:**
  - `.is-ready`: amber frame
  - `.is-cooling`: greyed art
  - `.is-active`: teal, channelling or toggled
  - `.is-locked` / `:disabled`
  - `.is-ready-burst`: add it for one frame to play the ember burst; restart it by toggling the class
- **Modifiers:** `--ult` (80 px, gold frame), `--sm` (52 px).
- **Charges:** `__charges` sits top-right.
- **Kit order** (matches the v1 HUD): LMB · RMB · Shift · Q · E · R.
- **Refusing a cast while cooling:** add `.pk-anim-shake` plus a refusal toast.

### `.pk-bar`: HP / stamina

```html
<div class="pk-bar" style="--v:.62; --ghost:.78; --trail:.7; --n:4"
     role="meter" aria-label="HP" aria-valuemin="0" aria-valuemax="300" aria-valuenow="186">
  <div class="pk-bar__head"><span class="pk-bar__label">HP</span><span class="pk-bar__num">186 / 300</span></div>
  <div class="pk-bar__track"><div class="pk-bar__well">
    <i class="pk-bar__trail"></i><i class="pk-bar__ghost"></i><i class="pk-bar__fill"></i>
  </div></div>
</div>
```

- **API knobs** (each 0…1, animated with `transform: scaleX`):
  - `--v`: current value
  - `--ghost`: striped ghost-heal target (incoming heal over time)
  - `--trail`: coral damage trail, which lags 250 ms behind `--v`
  - `--n`: number of segments for notches (0 = none)
  - `--pk-bar-h`, `--pk-bar-slant`, `--pk-bar-fill`, `--pk-bar-ghost`
- **Variants:**
  - default: HP, emerald
  - `--stamina`: amber, thin
  - `--shield`: indigo ward, thin
  - `--enemy`: coral
  - `--sm`
- **Critical state:** `.is-critical` makes the fill and track coral and pulses the fill. Apply it below 20%.
- **Head:** it's optional; the HUD can render label and number elsewhere.

### `.pk-ring`: faceted bronze ChannelRing

```html
<div class="pk-ring pk-ring--extract" style="--p:.58" role="progressbar" aria-label="Extracting" aria-valuemin="0" aria-valuemax="100" aria-valuenow="58">
  <svg class="pk-ring__svg" viewBox="0 0 100 100" aria-hidden="true">
    <polygon class="pk-ring__disc"   points="50,14 68,18.82 81.18,32 86,50 81.18,68 68,81.18 50,86 32,81.18 18.82,68 14,50 18.82,32 32,18.82"/>
    <polygon class="pk-ring__ink"    points="50,8 71,13.63 86.37,29 92,50 86.37,71 71,86.37 50,92 29,86.37 13.63,71 8,50 13.63,29 29,13.63"/>
    <polygon class="pk-ring__bronze" points="(same as ink)"/>
    <polygon class="pk-ring__facets" points="(same as ink)" pathLength="12"/>
    <polygon class="pk-ring__rim"    points="50,3 73.5,9.3 90.7,26.5 97,50 90.7,73.5 73.5,90.7 50,97 26.5,90.7 9.3,73.5 3,50 9.3,26.5 26.5,9.3"/>
    <polygon class="pk-ring__seam"   points="50,13 68.5,17.96 82.04,31.5 87,50 82.04,68.5 68.5,82.04 50,87 31.5,82.04 17.96,68.5 13,50 17.96,31.5 31.5,17.96"/>
    <polygon class="pk-ring__prog"   points="(same as ink)" pathLength="100"/>
  </svg>
  <span class="pk-ring__center"><span class="pk-ring__time">4.2</span><span class="pk-ring__unit">sec</span></span>
  <span class="pk-ring__label pk-tag pk-tag--extracted">Extracting</span>
</div>
```

- `kit.html` has a `ring()` builder you can copy.
- **API knobs:**
  - `--p`: progress, 0…1
  - `--pk-size`: 120 px; `--sm` is 84 px
  - `--pk-ring-color`
- **Variants:**
  - `--extract`: teal
  - `--revive`: emerald
  - `--drink`: amber
  - `--bleed`: coral. Drive `--p` downward; the ring pulses.
- **Interrupt state:** `.is-interrupted` turns the ring coral with a dashed progress stroke. Pair it with `.pk-anim-shake`, a `✕` in `__time` and a coral label.
- **Label:** it hangs below the ring. Leave room for it, about 30 px.

### `.pk-tag`: chamfered label chip

- `<span class="pk-tag pk-tag--extracted">Extracted</span>`.
- 24 px tall, 12 px uppercase.
- **Variants:**
  - `--extracted`: teal
  - `--lost`: coral, struck through, for "tag lost"
  - `--new`: amber
  - `--danger`
  - `--ally`
  - `--arcane`
  - `--muted`
  - `--tier`: put `data-tier` on it and a `.pk-pip` child
- Not a touch target.

### `.pk-toast`: refusal / info / success

```html
<div class="pk-toast pk-toast--refusal pk-anim-shake" role="status">
  <span class="pk-toast__icon"><svg class="od-icon"><use href="#i-hand"/></svg></span>
  <span class="pk-toast__text">
    <span class="pk-toast__title">Can't go in the Safe Pocket</span>
    <span class="pk-toast__body">Weapons and armour can't go in the Safe Pocket.</span>
  </span>
  <button class="pk-btn pk-btn--secondary pk-btn--sm pk-toast__action" type="button">Undo</button>  <!-- optional -->
</div>
```

- **Variants:** `--refusal`, `--info`, `--success`.
- **Entering:** add `.pk-anim-slide` (info) or `.pk-anim-shake` (refusal).
- **Leaving:** add `.is-leaving`, then remove the element after 200 ms.
- **Wording:** refusals always name the specific rule.
- Put toasts in an `aria-live="polite"` container.

### `.pk-tabs` / `.pk-tab`

```html
<div class="pk-tabs" role="tablist" aria-label="Vault filters">
  <button class="pk-tab" role="tab" type="button" aria-selected="true">All <span class="pk-tab__count">16</span></button>
  …
</div>
```

- The current tab (`aria-selected="true"` or `.is-current`) gets the painted plate and bronze-hi text.
- Hover lights the fill only; text goes brighter, never greyer.
- The strip scrolls horizontally when it is narrow.

### `.pk-rail-item`

```html
<a class="pk-rail-item" href="…" aria-current="page"><svg class="od-icon">…</svg><span class="pk-rail-item__label">Dive</span></a>
<button class="pk-rail-item" type="button" aria-expanded="false"><svg class="od-icon">…</svg><span class="pk-rail-item__label">Vault &amp; Kit</span><span class="pk-tag pk-tag--new pk-rail-item__badge">4 new</span></button>
```

- **`aria-current="page"`** marks where you are: bronze plate and an amber icon.
- **`aria-expanded="true"`** means its panel is open: teal plate.
- **`--compact`:** 72×60, icon above a 12 px label, with the badge in the corner. Use it for touch.

### Effects and motion

All motion classes are gated by `prefers-reduced-motion: no-preference`. With reduced motion, the end state shows immediately and the fx layers are hidden. Everything animates only `transform` and `opacity`, except the cooldown sweep and the ring progress, which repaint a gradient or stroke.

| Class | Keyframes | Duration | Use |
|---|---|---|---|
| `.pk-anim-slam` | `pk-slam-in` | 320 ms, overshoot | Panels, verdicts, banners entering |
| `.pk-anim-slide` | `pk-slide-in` | 320 ms | Toasts, slide-over panels |
| `.pk-anim-reveal` | `pk-reveal` | 320 ms. Stagger with `--i` (×40 ms). | Loot rows, items revealed |
| `.pk-anim-shake` | `pk-shake` | 300 ms | Refusals |
| `.pk-anim-exit` | `pk-exit` | 200 ms, ease-in | Leaving |
| `.pk-anim-brush` (on `.pk-title`) | `pk-brush-in` | 400 ms | Title stroke paints in |
| `.pk-fx-splash.is-on` | `pk-splash` | 400 ms | Ink splash behind a reveal. Colour: `--pk-fx-color`. |
| `.pk-fx-embers.is-on` | `pk-ember` | 400 ms | Ember burst: T5 loot, ability ready, level-up |

- **Restarting** an animation: remove the class, read `offsetWidth`, then add it again.
- **The fx layers** are children of a facet component and sit behind its frame (`z-index: -3`).

### Touch

- Add `.pk-touch` to a touch layout root. Coarse pointers get the same sizes automatically.
- What it changes: abilities become 60 px, slots 64 px, `--sm` belt slots 48 px, and `--sm` buttons 44 px.
- Keycaps are hidden on touch. Every target is 44 px or larger.

## 4. Map to v1 components

| v1 component (flow) | Painted kit piece |
|---|---|
| Panels and cards everywhere (`.panelish`, ChestPanel, SatchelPanel, settlement cards) | `.pk-panel` (+ `--raised` for nested, `--quiet` in the HUD) |
| HubPanel / slide-over (lobby) | `.pk-panel--raised` + `.pk-anim-slide` |
| DiveButton (lobby), Return to Guildhall | `.pk-btn--primary --lg` with `__label` + `__sub` |
| Generic `.btn`, Take all / Sort / Undo | `.pk-btn--secondary` (`--sm`), danger cases use `--danger` |
| HeroPicker cards, squad frames, player frame (lobby, HUD) | `.pk-frame--medallion` (`--self`, `--ally`, `--down`) |
| ItemSlot / SlotCell (inventory), GearSlot + RarityFrame (lobby), haul ItemRow | `.pk-slot` / `.pk-slotcell` / `.pk-slot--row` |
| TierMark / tier pips | `.pk-pip` (+ `.pk-tag--tier`) |
| LivesPips | `.pk-lives` (`--last`) |
| ExtractedTag (incl. "tag lost") | `.pk-slot__seal` on slots, `.pk-tag--extracted` / `--lost` in text |
| Kit bar (HUD: LMB · RMB · Shift · Q · E · R) | `.pk-ability` + `.pk-key` (`--ult` for R) |
| TacticalBelt (HUD) | `.pk-slotcell` with `.pk-slot--sm` + `.pk-key` 1–4 |
| HP / stamina / ghost heal / regen (HUD) | `.pk-bar` (`--ghost`, `--trail`, `--stamina`, `.is-critical`) |
| XP / contract progress (lobby) | `.pk-bar--sm` (use `--stamina` or a custom `--pk-bar-fill`) |
| ChannelRing: revive / extract / drink / bleed-out (HUD, inventory) | `.pk-ring` + variants, `.is-interrupted` |
| RefusalTip / ActionToast (inventory), HUD refusals | `.pk-toast--refusal` / `--info` / `--success` + `.pk-anim-shake` |
| VaultPanel filter chips (inventory) | `.pk-tabs` / `.pk-tab` with `__count` |
| NavRail (lobby) | `.pk-rail-item` (`--compact` at 844×390) |
| Section headings, verdict ("Extracted", "Fallen"), hero names | `.pk-title` (`--coral` for Fallen, `--rift` for Extracted) |
| Badges ("4 new", "3 open", NEW flag) | `.pk-tag--new`, `.pk-slot.is-new` |
| Presenter rails (all flows) | **Not in the kit.** It stays as cool, mono prototype chrome so it never reads as game UI. |

## 5. Known limits

- **Texture rendering:** the painted textures are SVG noise rendered by the browser. They are not hand-painted art, so they suggest brushwork rather than replace it. If the art team paints frame textures later, swap them in through `--pk-frame` and `--pk-fill`. The markup won't change.
- **Ink on chamfers:** at very small sizes (under about 24 px) the ink on the chamfers thins out. Tags and keys use 1.5 px ink for that reason.
- **Medallion outline:** the outline comes from `filter: drop-shadow`, so medallions and pips create stacking contexts. Overlay badges stay inside them.
- **Sample content:** the sample text on `kit.html` uses item names, numbers, cooldowns and timers that are sample values, not balance data. The GDD facts it does show are the 4-slot belt, the Safe Pocket rules and the 180 m extraction charge.
