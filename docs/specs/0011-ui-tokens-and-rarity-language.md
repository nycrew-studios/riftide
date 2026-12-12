# SPEC-0011: UI tokens, type scale, rarity language and painted frames

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Hiran (HUD owner) |
| Created | 2026-12-11 |
| GDD sections | §4.2 Rarity tiers, §9 Visual direction |
| Tracking | [UI exploration](../ui-open-design-exploration.md) · Open Design project `riftide-ui-exploration` (`shared/tokens.css`, `painted/shared/paint.css`, `riftcut-d2/shared/riftcut.css`) |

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
| **Open Design round 3, Riftcut Ledger kit, **decided design 2** ([`riftcut.css`](../ui-open-design/prototype/riftcut-d2/shared/riftcut.css), [`KIT_NOTES.md`](../ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md), [art direction](../ui-open-design/prototype/riftcut-d2/ART_DIRECTION.md))** | **Supersedes the round-2 paint layer.** The `--rc-*` palette (ink, obsidian, Ward Cobalt, Rift Teal, Rupture Coral, Relic Brass, field-ledger paper). The same facet recipe with thicker ink (3/2 px), a hard offset ink shadow and low-poly facet shading on cut corners. Six signature components: shard banner, rift seam, ledger pane (paper), plate tile, state-coloured ledger row, cost chit, plus the prompt footer. Design 2 adds the hub top tab bar (`.rc-topnav`), the action bar (`.rc-action`) and raid density (`.rc-raid`). | Copying the reference game's look one-to-one (torn ribbons, scroll curls, its palette or fonts). Round 2's carved serif and bronze-hairline frames. |
| **Open Design exploration (`shared/tokens.css`)** | The `--rt-*` token names, the T1–T5 colour ladder, and a carved display serif + humanist sans + tabular mono. All three OD flows built on them, and the result read as one product. | Google Fonts from a CDN at runtime; we self-host (see §4). Also the warning: left alone, the three flows invented **three different rarity shape languages** (HUD: dot count; lobby: diamond pips + frame silhouettes; inventory: ●▲◆⬢★). The lobby's diamond tier pips collide with the diamond durability-lives pips. This spec fixes one language. |

## 3. Player-facing behaviour

- **Rarity is readable without colour.** Every item tile, tooltip header and loot reveal carries the tier colour **and** a tier shape pip from the OD inventory flow (T1 ● circle, T2 ▲ triangle, T3 ◆ diamond, T4 ⬢ hexagon, T5 ★ star). Frame weight also grows with tier (1 px → 2 px → inset double → gold + crimson inner rim). Diamonds outside the pip are reserved for durability lives. A colour-blind player can still tell the tiers apart.
- **One type scale.** Display serif only for "moments" (screen titles, deploy, extract, death, settlement). Humanist sans for labels and body. Tabular mono for every number that changes (HP, timers, weight, gold, cooldowns).
- **Contrast.** All text on panels meets WCAG AA (4.5:1) at the smallest size we use (12 px at 1280×720). There is no 9 px text.
- **Riftcut frames (round 3, supersedes round 2's painted frames).** Every panel, row, tile, button, toast, tab and tag is one facet:
  - a cut-corner silhouette with low-poly facet shading on the cuts;
  - a 3 px ink outline (2 px on small shapes) and a hard offset ink shadow;
  - a **solid** fill: obsidian for browsing, **ledger paper** for reading and for icon tiles.

  Each screen spends saturation on **one shard banner** (cobalt in the hub, teal in the raid, coral for Fallen). List titles are coloured by state (teal can, coral can't + ✕ glyph, brass complete). No raster frame images and no noise textures.
- **Type (round 3).** Display: Big Shoulders Display caps for titles, row titles, verbs and big numbers. UI: Barlow / Barlow Semi Condensed. Flavour: Spectral italic, on paper only. Small changing numbers use Barlow with tabular figures.
- **No change in behaviour.** This spec only changes tokens, type and frame paint. Layouts move in later specs.

## 4. Rules & tunables (sim)

No sim rules. This is client presentation only (AGENTS.md principle 1).

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Rarity T1–T5 colours | `web/src/ui/riftcut/tokens.css` · `--rt-t1..t5` | `#9a9a9f #6fbf5a #4f8fe8 #a66be0 #e0a43c` | AA contrast on `--rt-panel` | T5 accent `#c8363f` |
| Type scale | `web/src/ui/riftcut/tokens.css` · `--rt-fs-{xs,sm,md,lg,xl,display}` | 12/13/15/18/24/36 px at 1080p | min 12 px | Scales with `clamp()` down to 844×390 |
| Riftcut palette | `web/src/ui/riftcut/tokens.css` · `--rc-ink`, `--rc-row`, `--rc-cobalt*`, `--rc-teal*`, `--rc-coral*`, `--rc-brass*`, `--rc-paper*`, `--rc-on-paper`, `--rc-flavour`, `--rc-emerald`, `--rc-amber` | Values from `riftcut.css` | Mood-board colours (cobalt = Arcane Indigo saturated) | Text on paper uses `--rc-on-paper` (13.0:1), `--rc-paper-coral`, `--rc-paper-teal`; `--rc-slate` never for text |
| Fills | `web/src/ui/riftcut/*.css` · `--rc-fill`, `--rc-fill-x` | Near-flat 2-stop gradients; paper adds a 24 px survey grid at 5.5 % ink | No `feTurbulence` or noise layers | Pablo, 2026-12-11: "more solid" |
| Facet cuts | `web/src/ui/riftcut/*.css` · `--rc-c1..c4`, `--rc-lw`, `--rc-line` | Per component (5–30 px); tiles scale with `--rc-size` | Tile corner parts still don't scale (round-3 kit gap) | |
| Fonts | `web/public/fonts/*` · `--rt-font-{display,ui,num,flavour}` | Big Shoulders Display / Barlow (+ Semi Condensed) / Spectral italic | self-hosted `woff2`, total ≤ 250 KB | Fallbacks to today's stacks |

Events: none.

## 5. Feel matrix

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Item appears (any surface) | Not needed: static token swap | Not needed: rarity stings belong to backlog #8 | None | Tier frame + shape pip | None |
| Hover / focus item | 120 ms rim brighten (`--rt-dur-fast`) | Not needed (UI hover sound is out of scope) | None | Tooltip header in tier colour | None |

## 6. Acceptance criteria

1. **AC-1:** Given the built client, when any UI stylesheet is grepped, then there are no raw colours (hex, `rgb()`/`rgba()`/`hsl()` with numbers, named colours) outside `web/src/ui/riftcut/tokens.css` and the art/skin files. Phase 0 enforced this on the kit files `web/src/ui/riftcut/*.css`; Phase 8 extends it to every UI stylesheet under `web/src` (exempt list in §9). → `web/tests/uiTokens.spec.ts` (new, Vitest, reads the CSS files)
2. **AC-2:** Given an item tile of tier N (1..5), when it renders, then it has class `tier-N`, a `--rt-tN` frame colour and a `.tier-pip` with the N-specific shape. → `web/tests/uiTokens.spec.ts`
3. **AC-3:** Given the 1280×720 viewport, when the raid HUD, loot drawer and hub render, then no text node has a computed `font-size` under 12 px. → `web/tests/visual.spec.ts` (Gate 6: raid HUD; Gate 11: every hub tab and the loot screen; helper `web/tests/helpers/textFloor.ts`) and `web/tests/uiTokens.spec.ts` (no declared size under 12 px in any UI stylesheet)
4. **AC-4:** Given the token colour pairs, when contrast is computed, then every text/fill pair of every kit component is ≥ 4.5:1 (≥ 3:1 for large display text: ≥ 24 px, or ≥ 18.66 px bold). → `web/tests/uiTokens.spec.ts`
5. **AC-5:** Given any UI stylesheet, when it is grepped, then there is no `feTurbulence` or raster frame image (`border-image: url(…png|webp)`) on UI chrome. Painted surfaces use the facet classes from `web/src/ui/riftcut/*.css`. → `web/tests/uiTokens.spec.ts`

## 7. Test plan

- Impact areas: UI/HUD/CSS, so `make test-plan` selects the Vitest UI specs plus the 3-viewport Playwright visual gate.
- New: `web/tests/uiTokens.spec.ts`.
- Manual: (1) open the hub, Vault & Kit, and check that T1–T5 items are distinguishable in greyscale (DevTools → Rendering → emulate achromatopsia). (2) Dive, press Tab, and check that the weight readout matches the label scale. (3) Repeat at 844×390 `?touch=1`.

## 8. Out of scope / open questions

- [ ] T3's ◆ pip vs the ◇◆ lives pips: is the different position and size (pip top-left, lives along the bottom) enough, or should T3 change shape? **Pablo decides after a greyscale check.**
- [x] Final font choice: **Big Shoulders Display**, Barlow / Barlow Semi Condensed, Spectral italic (Pablo, 2026-12-11).
- [ ] Whether `aaaTheme.css` and `meta/themeRevamp.css` merge into `tokens.css` in this spec or in a follow-up cleanup. The port plan puts it in Phase 8 (cleanup); Phase 0 only adds the new files. **Hiran confirms.**
- World-space rarity (loot beams, ground glow) is backlog #8, not this spec.

## 9. Changelog

- 2026-12-11: Draft, from the Open Design UI exploration.
- 2026-12-11: Added the painted frame layer (`--pk-*` tokens, facet recipe, solid fills, AC-5) from round 2, after Pablo asked for the UI to match the low-poly painted art and then for solid fills instead of the cloudy texture.
- 2026-12-11: Round 3 "Riftcut Ledger" replaces the painted frame layer: `--rc-*` tokens, thicker ink + hard shadow, paper reading surfaces and icon tiles, one shard banner per screen, state-coloured row titles, new type stack. Pablo asked for something more distinctive, after the principles of Supergiant-style menus.
- 2026-12-11: Riftcut design 2 is the **decided** design. Kit paths now point at `riftcut-d2`. Added `.rc-topnav`, `.rc-action` and `.rc-raid` (smaller, see-through raid chrome that turns solid on hover; `prefers-contrast: more` makes it near-opaque). Port order is in [ui-riftcut-port-plan.md](../ui-riftcut-port-plan.md).
- 2026-12-11: Fonts decided (Big Shoulders Display, Barlow, Spectral). Phase 0 of the port plan delivers AC-2, AC-4, AC-5 and AC-1 for the new kit files; AC-1 and AC-3 across all UI land in Phase 8.
- 2026-12-11: Phase 0: paths (`web/src/ui/riftcut/tokens.css`, `web/src/ui/riftcut/*.css`); contrast fixes (AC-4 now tests every component text/fill pair; banners, coloured plates, tier-name text variants `--rt-t3-text` / `--rt-t4-text`, `--rc-text-mute`); every kit `rgba()` moved to a token (AC-1).
- 2026-12-11: Phase 8 (cleanup). AC-1 and AC-3 now hold for all UI.
  - **Exempt from AC-1:** `web/src/ui/riftcut/tokens.css` (the token file) and `web/src/editor/editor.css` (Map Studio, a desktop dev tool, not game UI). **No art or skin stylesheet is exempt**: `artTheme*.css` use tokens too. Colours that TypeScript computes (SVG art, floating combat text, gear-tier data) are not stylesheets and are out of scope.
  - **Tokens:** colours of the sheets that are not on the kit yet are `--hud-*` tokens, one per base colour; a translucent use keeps its own alpha (`rgb(var(--hud-x-rgb) / .22)`). Near-equal colours share a token (CIE76 ΔE ≤ 5 among themselves, ≤ 4 to an existing `--rc-*` token; dark colours, L* < 30, also stay within 4 of each channel so large surfaces keep their hue).
  - **AC-3:** every declared size under 12 px in the legacy sheets is now 12 px.
  - **Deleted:** 501 CSS rules that nothing uses, including the `.inv-tile*`, `.cm-*` (old hall), `.tt-*` (old tooltip), old settlement, merchant, market and skill-tree rules, the paper-doll header rules (only a test still calls `createPaperDoll()`) and the `#onboarding-strip` rule.
  - **Files:** `meta/meta.css` (2141 lines) is replaced by `meta/hub.css`, `meta/dive.css`, `meta/modals.css` and `meta/panels.css`. The styles that `feedbackModal.ts` injected are now `feedbackModal.css`.
- 2026-12-11: Phase 8 review fixes. `web/src/style.css` (1089 lines) is now an import hub for `styleBase.css` and `styleOverlays.css` (same cascade order), so every UI sheet is under 600 lines. Dev tools are exempt from AC-1 and AC-3 like `editor/editor.css`: the `<style>` blocks of `web/style-lab.html` and `web/map-editor.html`. Out of scope, recorded for later: SVG / DOM colours set in TS for the minimap, full map and float text (`ui/minimap.ts`, `ui/fullMap.ts`, `ui/mapLayout.ts`, `feedback/floatText.ts`), and AC-3 computed checks for the pause menu, settlement, legacy picker and modals (the CSS floor test covers their declared sizes). `backdrop-filter` in `ui/feedbackModal.css` is moved from injected CSS, not new.
