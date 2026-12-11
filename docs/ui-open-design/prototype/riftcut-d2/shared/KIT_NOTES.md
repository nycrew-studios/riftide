# Riftcut Ledger kit v1.1: KIT_NOTES (stable class API) · design 2

- **Files:** `riftcut/shared/riftcut.css` (the kit), `riftcut/shared/kit.html` (living sheet), `riftcut/shared/keystone.html` (the reference-structure screen: list + ledger pane + cost chits + prompt footer), this file. Direction: `riftcut/ART_DIRECTION.md`.
- **Stack:** vanilla CSS, no build. Every shape is CSS `clip-path` + gradients or an inline SVG data URI. No raster chrome, no noise textures.
- **Prefix:** kit = `--rc-*` / `.rc-*`. Pages use their own prefix (`.hud-*`, `.lobby-*`, `.inv-*`).

## Setup

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600;700&family=Big+Shoulders+Display:wght@700;800;900&family=Spectral:ital@1&display=swap">
<link rel="stylesheet" href="../shared/riftcut.css">
```

Add `.rc-touch` to `<body>` for the 844×390 touch preview (raises small targets to 44 px).

## The facet recipe

Every cut shape (`.rc-panel .rc-ledger .rc-tile .rc-row .rc-cost .rc-btn .rc-key .rc-tab .rc-toast .rc-tag .rc-rail__item .rc-ability .rc-medallion .rc-plate .rc-cut .rc-shard`):

- `::before` = ink silhouette, `::after` = fill inset by `--rc-lw`, both clipped to the cut polygon. The element carries a hard ink drop shadow via `filter`.
- **Do not use `::before`/`::after` on these elements yourself**; add a child.
- **Knobs (API):** `--rc-c1..c4` (cut at TL/TR/BR/BL, px), `--rc-lw` (ink width), `--rc-line` (ink colour/paint), `--rc-fill` (fill paint), `--rc-fill-x` (one extra top layer: crack, band, notch).
- Cut corners get a low-poly facet: lighter triangle at TL, darker at BR (`--rc-facet-hi/lo`).
- `.rc-cut` gives you the bare recipe for a custom shape.

## Tokens

See the top of `riftcut.css`. Key ones: `--rc-ink`, `--rc-row`, `--rc-cobalt(-hi/-lite/-deep)`, `--rc-teal(-hi/-deep)`, `--rc-coral(-hi/-deep)`, `--rc-brass(-hi/-deep)`, `--rc-paper(-hi/-shade/-edge)`, `--rc-on-paper(-dim)`, `--rc-flavour`, `--rc-paper-coral`, `--rc-paper-teal`, `--rc-emerald`, `--rc-amber`, `--rc-text(-dim/-mute)`, `--rc-t1..t5`.
Type: `--rc-font-display` (Big Shoulders Display, caps), `--rc-font-ui` (Barlow), `--rc-font-cond` (Barlow Semi Condensed), `--rc-font-flavour` (Spectral italic). Floor 12 px.
Text rules: `--rc-text-mute` only ≥ 14 px. On paper use `--rc-on-paper`, `--rc-paper-coral`, `--rc-paper-teal`, never the bright coral/teal.

## Components

| Class | What | Modifiers / parts |
|---|---|---|
| `.rc-banner` | Shard banner: saturated plane, notched left, fractured right end, teal crack seam, trailing shards. **One per screen.** | `__title` `__sub` `__shards > i.rc-shard ×3` · `--teal` (raid) `--coral` (danger/Fallen) `--brass` `--sm` · `.is-slam` entrance |
| `.rc-seam` | Glowing rift crack divider | `--coral` `--v` (vertical) |
| `.rc-panel` | Obsidian container with a dog-ear cut TR | `--solid` `--danger` `--rift` `--cobalt` `--flush` `--paper` · `__head` · knob `--rc-pad` |
| `.rc-ledger` | Field-ledger paper reading pane with survey grid + folded corner | `__head` `__stamp` (brass hex; put an `<img>` inside) `__kicker` `__title` `__body` `__rule` `__facts` (dl) `__flavour` · `.is-swap` cross-fade |
| `.rc-tile` | Pale plate tile for illustrated icons; rarity band along the bottom | set `data-tier="1..5"`; parts `__art` `__art--bleed` `__glyph` `.rc-pip` `__badge(--new/--up/--lock/--short)` `__count` `.rc-lives` `__seal(--none)` · sizes `--sm` 52 · default 72 · `--lg` 104 · `--xl` 140 · knob `--rc-size` · `--dark` (HUD) · states `.is-empty .is-locked .is-selected/[aria-pressed|selected] .is-refused .is-drop` |
| `.rc-tilecell` | Tile + caption under it | `__cap` |
| `.rc-pip` | Tier shape pip ● ▲ ◆ ⬢ ★ | inherits `data-tier` |
| `.rc-lives` | Durability diamonds | `> i` (`.is-spent`), `--last` |
| `.rc-row` | Dark list row, slanted right end, **title colour = state** | `__main __title __meta __aside` · `--ok` (teal) `--short` (coral) `--maxed` (brass) `--locked` · selected via `.is-selected` / `aria-selected="true"` / `aria-current="true"` (cobalt wash + teal crack + slide) |
| `.rc-list` | Row list | `--rail` (left rail) + `.rc-list__knob` (position it by JS) |
| `.rc-cost` / `.rc-costs` | Paper cost chit: name, art, big need, "have N" | `__name __art __need __have` · `.is-short` `.is-refused` · `.rc-coin` = drawn gold coin |
| `.rc-btn` | Cut button, hard shadow | `--primary` (amber, one per screen) `--cobalt` `--teal` `--danger` `--paper` · `--lg --sm --icon --block` · `__stack __sub` |
| `.rc-key` | Faceted keycap | `--sm` `--mouse` |
| `.rc-prompts` / `.rc-prompt` | Prompt footer: key + verb | `__group` · `--teal --amber --coral --paper` (default cobalt-hi) · `aria-disabled` |
| `.rc-tabs` / `.rc-tab` | Tabs under a banner; current = paper | `.is-current` / `aria-selected|pressed` · `__count` |
| `.rc-tag` | Small cut chip | `--teal --coral --brass --cobalt --emerald --amber --paper --muted` |
| `.rc-bar` | Ink-outlined slanted bar | `__fill` (`--v` 0..1) `__ghost` (`--g`) `__tick` (`--at`) · `--hp --ally --enemy --ward --teal --carry(.is-medium/.is-heavy/.is-over)` · `--seg` (`--rc-seg-w`) · `--sm --lg` · `.is-low` · `.rc-barhead` |
| `.rc-ability` | HUD ability plate, cut octagon, conic cooldown | `__art __cd (--cd 0..1) __sec` + child `.rc-key` · `.is-ready .is-burst .is-refused` · `--ult --sm` |
| `.rc-medallion` | Hex portrait | `__badge` · `--self --ally --cobalt --open --sm --lg` · `.is-down` |
| `.rc-ring` | 12-facet channel ring | `--p` 0..1 · `__center __time __label` · `--extract --search --revive --danger` |
| `.rc-toast` | Plate toast with accent band | `__icon __title __text` · `--refusal --success --ally --brass` · `.is-in .is-leaving` |
| `.rc-rail` / `.rc-rail__item` | Hub nav | `.is-current`/`aria-current="page"` (cobalt) · `aria-expanded="true"` (teal) · `__badge` |
| `.rc-topnav` | **Design 2.** Hub shell bar: brand left, tabs centred, account/gold right; teal crack along its bottom. Tabs, in this order everywhere: Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings | `__brand __name __where __tabs __end` · tabs are `.rc-tab.rc-tab--nav` (`.is-current` / `aria-current="page"` = paper) with optional `.rc-tab__icon` and `.rc-rail__badge` |
| `.rc-action` / `.rc-actions` | **Design 2.** HUD action bar directly above the kit bar for every in-progress action (never centre screen) | `__icon __label __what __time __track > __fill __hint` · `--p` 0..1 · `--drink --revive --search --extract --downed` · `.is-in .is-interrupted .is-done` · `--sm` · `.rc-actions` stacks two |
| `.rc-raid` | **Design 2, decided.** Raid density scope: see-through chrome (`--rc-raid-a` .58), readable panes (`--rc-raid-a-read` .86), solid on hover/focus (`--rc-raid-a-hot` .94); outlines stay solid; lighter shadows; ink halo on text; `prefers-contrast: more` turns it off | put on the HUD root and in-raid windows |
| `.rc-plate` | Generic HUD obsidian plate (timer, purse) | `--teal --coral` |
| Type | `.rc-title(--sm/--hero) .rc-eyebrow .rc-label .rc-num(--ui) .rc-flavour .rc-halo .rc-gold .rc-ok .rc-short .rc-display` | |

## Composition rules

1. One `.rc-banner` per screen (the saturated plane). Hub = cobalt, raid = teal, Fallen/danger = coral.
2. Reading text lives on `.rc-ledger` (paper). Lists live on `.rc-row` (obsidian).
3. Illustrated icons sit on `.rc-tile` (paper) in menus; `.rc-tile--dark` only in the HUD.
4. State = `.rc-row--ok/--short/--maxed` title colour **plus** a badge glyph.
5. Every screen with actions ends in `.rc-prompts` with specific verbs.
6. Hub scenery stays visible: use `--rc-veil-left` / `--rc-veil-bottom`, not blur.
7. **Design 2:** the hub follows the game's flow (top tab bar; party → map → dive) while placement stays design 1's (see ART_DIRECTION §3). In a raid the centre stays clear. In-progress actions use `.rc-action` above the kit bar; `.rc-ring` is for world-space markers only, never a centre-screen progress circle.
8. **Copy:** no guild wording. The hub is the Sanctuary; raiders dive into ruptures, clear the monsters, close or stabilise the ruptures and extract.
