# SPEC-0011: UI tokens, type scale, rarity language and painted frames

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran (HUD owner) |
| Created | 2026-12-11 |
| GDD sections | §4.2 Rarity tiers, §9 Visual direction |
| Tracking | [UI exploration](../ui-open-design-exploration.md) · Open Design project `riftide-ui-exploration` (`shared/tokens.css`, `painted/shared/paint.css`) |

## 1. Problem

The UI has no single source for colour, type or rarity. Tokens are spread across `aaaTheme.css` (`--aaa-*`), `artTheme*.css`, `meta/themeRevamp.css` (`--brass`, `--obsidian-*`, `--parchment`) and many hard-coded hex values. Three font stacks are mixed without a scale. In the current screens:

- "CARRY 13.1kg / 30.0kg" is set in a large unstyled sans, right next to 9 px uppercase labels ([05-raid-pack-drawer](../ui-open-design/current/05-raid-pack-drawer-1920.jpg)).
- Rarity shows only as a tiny "T1" text tag. Nothing in colour or shape tells a T4 from a T1 at a glance, which works against GDD §4.1 ("rarity-tinted trim … instant loot readability").

Every later UI port (SPEC-0012 to SPEC-0014) needs one shared set of tokens. This spec is a prerequisite for them.

## 2. References

| Source | What we take | What we skip |
|---|---|---|
| **Diablo IV / Path of Exile** | Rarity carried by frame colour plus the name colour, using a consistent tier ladder. | Rarity beams on the ground. Those belong to world VFX (backlog #8), not the UI layer. |
| **Escape from Tarkov** | Dense numeric readouts in a monospace face with tabular figures, so numbers don't jitter. | Tarkov's flat grey panels. We keep the painterly obsidian + brass. |
| **Open Design round 2, painted kit ([`paint.css`](../ui-open-design/prototype/painted/shared/paint.css), [`KIT_NOTES.md`](../ui-open-design/prototype/painted/shared/KIT_NOTES.md), [kit sheet](../ui-open-design/prototype/painted/shared/kit.html))** | The `--pk-*` palette taken from the asset mood board (Obsidian Slate, Tarnished Bronze, Rupture Coral, Huntress Emerald, Arcane Indigo, plus amber and rift teal). The **facet** recipe: an ink outline plus a bronze frame on `::before`, clipped to a chamfered polygon, and the fill on `::after`. Chamfers are per-corner custom properties, so panels, buttons, slots and ability plates share one shape language that echoes the low-poly world. | The kit's feTurbulence "wash" and dry-brush streak textures on fills. Pablo rejected them as a cloudy midnight blotch, so fills are solid. Also its CDN fonts. |
| **Open Design exploration (`shared/tokens.css`)** | The `--rt-*` token names, the T1–T5 colour ladder, and a carved display serif + humanist sans + tabular mono. All three OD flows built on them, and the result read as one product. | Google Fonts from a CDN at runtime; we self-host (see §4). Also the warning: left alone, the three flows invented **three different rarity shape languages** (HUD: dot count; lobby: diamond pips + frame silhouettes; inventory: ●▲◆⬢★). The lobby's diamond tier pips collide with the diamond durability-lives pips. This spec fixes one language. |

## 3. Player-facing behaviour

- **Rarity is readable without colour.** Every item tile, tooltip header and loot reveal carries the tier colour **and** a tier shape pip from the OD inventory flow (T1 ● circle, T2 ▲ triangle, T3 ◆ diamond, T4 ⬢ hexagon, T5 ★ star). Frame weight also grows with tier (1 px → 2 px → inset double → gold + crimson inner rim). Diamonds outside the pip are reserved for durability lives. A colour-blind player can still tell the tiers apart.
- **One type scale.** Display serif only for "moments" (screen titles, deploy, extract, death, settlement). Humanist sans for labels and body. Tabular mono for every number that changes (HP, timers, weight, gold, cooldowns).
- **Contrast.** All text on panels meets WCAG AA (4.5:1) at the smallest size we use (12 px at 1280×720). There is no 9 px text.
- **Painted frames, solid fills.** Every panel, button, item slot, ability plate, toast, tab and tag is drawn as one facet:
  - a chamfered silhouette;
  - a 2 px ink outline;
  - a tarnished-bronze frame with a warm top rim light;
  - a **solid** slate fill (coral for danger, teal for Rift/Extracted).

  No raster frame images and no noise textures. Colour stays quiet until something happens.
- **No change in behaviour.** This spec only changes tokens, type and frame paint. Layouts move in later specs.

## 4. Rules & tunables (sim)

No sim rules. This is client presentation only (AGENTS.md principle 1).

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Rarity T1–T5 colours | `web/src/ui/tokens.css` · `--rt-t1..t5` | `#9a9a9f #6fbf5a #4f8fe8 #a66be0 #e0a43c` | AA contrast on `--rt-panel` | T5 accent `#c8363f` |
| Type scale | `web/src/ui/tokens.css` · `--rt-fs-{xs,sm,md,lg,xl,display}` | 12/13/15/18/24/36 px at 1080p | min 12 px | Scales with `clamp()` down to 844×390 |
| Painted palette | `web/src/ui/tokens.css` · `--pk-slate-0..3`, `--pk-bronze`, `--pk-gold`, `--pk-amber`, `--pk-coral`, `--pk-emerald`, `--pk-indigo`, `--pk-teal`, `--pk-ink` | Values from `paint.css` | Mood-board colours only | `--pk-slate` (#4b5875) is never used for text (2.4:1) |
| Fills | `web/src/ui/paint.css` · `--pk-fill-{slate,raised,coral,teal,amber}` | Near-flat 2-stop vertical gradients (`#171c2a → #131724` …) | No `feTurbulence` or noise layers | Pablo, 2026-12-11: "more solid" |
| Facet chamfers | `web/src/ui/paint.css` · `--pk-cut-{a,b,c,d}`, `--pk-fw`, `--pk-ink-w` | Per component (4–16 px) | Should scale with slot size (the round-2 kit gap) | |
| Fonts | `web/public/fonts/*` · `--rt-font-{display,ui,num}` | Cormorant SC / Alegreya Sans / JetBrains Mono | self-hosted `woff2`, total ≤ 250 KB | Fallbacks to today's stacks |

Events: none.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Item appears (any surface) | Not needed: static token swap | Not needed: rarity stings belong to backlog #8 | None | Tier frame + shape pip | None |
| Hover / focus item | 120 ms rim brighten (`--rt-dur-fast`) | Not needed (UI hover sound is out of scope) | None | Tooltip header in tier colour | None |

## 6. Acceptance criteria

1. **AC-1:** Given the built client, when any UI stylesheet is grepped, then there are no raw hex colours outside `web/src/ui/tokens.css` and the art/skin files. → `web/tests/uiTokens.spec.ts` (new, Vitest, reads the CSS files)
2. **AC-2:** Given an item tile of tier N (1..5), when it renders, then it has class `tier-N`, a `--rt-tN` frame colour and a `.tier-pip` with the N-specific shape. → `web/tests/uiTokens.spec.ts`
3. **AC-3:** Given the 1280×720 viewport, when the raid HUD, loot drawer and hub render, then no text node has a computed `font-size` under 12 px. → `web/tests/visual.spec.ts` (Gate 6 extension)
4. **AC-4:** Given the token colour pairs, when contrast is computed, then every text/panel pair is ≥ 4.5:1. → `web/tests/uiTokens.spec.ts`
5. **AC-5:** Given any UI stylesheet, when it is grepped, then there is no `feTurbulence` or raster frame image (`border-image: url(…png|webp)`) on UI chrome. Painted surfaces use the facet classes from `paint.css`. → `web/tests/uiTokens.spec.ts`

## 7. Test plan

- Impact areas: UI/HUD/CSS, so `make test-plan` selects the Vitest UI specs plus the 3-viewport Playwright visual gate.
- New: `web/tests/uiTokens.spec.ts`.
- Manual: (1) open the hub, Vault & Kit, and check that T1–T5 items are distinguishable in greyscale (DevTools → Rendering → emulate achromatopsia). (2) Dive, press Tab, and check that the weight readout matches the label scale. (3) Repeat at 844×390 `?touch=1`.

## 8. Out of scope / open questions

- [ ] T3's ◆ pip vs the ◇◆ lives pips: is the different position and size (pip top-left, lives along the bottom) enough, or should T3 change shape? **Pablo decides after a greyscale check.**
- [ ] Final font choice. Cormorant SC vs keeping Palatino for the display face. **Pablo decides.**
- [ ] Whether `aaaTheme.css` and `meta/themeRevamp.css` merge into `tokens.css` in this spec or in a follow-up cleanup. **Haran decides.**
- World-space rarity (loot beams, ground glow) is backlog #8, not this spec.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
- 2026-12-11: Added the painted frame layer (`--pk-*` tokens, facet recipe, solid fills, AC-5) from round 2, after Pablo asked for the UI to match the low-poly painted art and then for solid fills instead of the cloudy texture.
