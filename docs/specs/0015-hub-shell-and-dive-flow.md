# SPEC-0015: Hub shell and Dive flow

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §6.2 The Sanctuary, §6.3 World Premise, §8.2 Fair Monetization |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 1 · prototype [`riftcut-d2/lobby/`](../ui-open-design/prototype/riftcut-d2/lobby/DESIGN_NOTES.md) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md) |

## 1. Problem

The hub has seven small pills (Dive · Vault & Kit · Sanctuary · Locker · Merchants · Market · Settings, `NAV_TABS` in [`metaShell.ts`](../../web/src/ui/meta/metaShell.ts)) and a Dive tab that puts everything on one screen: hero line-up, kit card, contracts card, expedition card, a map picker modal and two launch buttons (`#dive-quick-btn` and `#dive-launch-btn`). Nothing tells a new player what order to do things in. The brand plate says "GUILDHALL", the settlement button says "Return to Hall" and the pause menu says "Guildhall / Class", but GDD §6.3 now says there is no guild and the hub is the **Sanctuary**. The Sanctuary tab's id is still `skills`, a leftover of the skill tree that the UI must no longer show.

Pablo (2026-12-11): the hub keeps a top tab bar (Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings); the Dive tab runs **1 Party → 2 Map → 3 Dive**; Contracts open from Dive; placement comes from design 2, not today's screens; no "guild" anywhere.

## 2. References

| Source | What we take | What we skip |
|---|---|---|
| **Riftcut design 2 prototype** ([`lobby/`](../ui-open-design/prototype/riftcut-d2/lobby/index.html), [`KIT_NOTES.md`](../ui-open-design/prototype/riftcut-d2/shared/KIT_NOTES.md)) | `.rc-topnav` (brand left, tabs centred, account and gold right, teal crack under it); numbered step chips joined by seams; recap rows that jump back to a step; one amber Dive in the footer; compact nav with short labels on touch. | The presenter (`?step=`, digit keys 1–9, arrow-key paging between screens). It is a review tool, not game flow. |
| **Arc Raiders / Hunt: Showdown lobbies** | A short, fixed pre-raid sequence (loadout, map, ready) with the launch button always in the same corner. | Their matchmaking screens; ours stay the existing online panel. |
| **Hades II menus** (via ART_DIRECTION P1, P8, P9) | One banner per screen, the scene visible behind the menu, a prompt footer with specific verbs. | Their art, fonts and names. |

## 3. Player-facing behaviour

### 3.1 Top tab bar

- **Who / when:** every hub screen except the settlement moment and the first-run class picker. It replaces `.meta-top-bar`.
- **Order and labels, everywhere:** Dive · Vault & Kit · Class · Sanctuary · Merchants · Market · Store · Settings. The current tab is a paper tab (`.rc-tab--nav.is-current`, `aria-current="page"`). The brand plate reads "RIFTIDE · Sanctuary". The end group keeps the existing account pills (Offline/Online, Sign in, callsign, Lv), gold and Friends.
- **Badges** (`.rc-rail__badge`) are counts, shown only when > 0, all derived from `MetaSnapshot`:
  - Dive: contracts completed and not claimed.
  - Sanctuary: a Scout Roost mission ready to claim.
  - Market: mailbox entries.
  - Friends (end group): invites plus incoming friend requests, as today.
- **1920×1080:** nothing is hidden; the brand reads "RIFTIDE · Sanctuary" and the end group shows every control, including Debug (F3).
- **1280×720:** the Offline/Online pill drops out of the end group so the eight tabs fit on one line. Labels stay full. At 1280 the pill alone was not enough, so at 1440 px and below the callsign also drops (review fix, 2026-12-11; Pablo to check). Between 1440 and 1760 px the bar only tightens (smaller tab padding, brand, gold and Friends).
- **844×390 `?touch=1`:** a compact row with an icon and a short label per tab (Dive, Vault, Class, Sanctum, Traders, Market, Store, Settings). It scrolls sideways with snap, the current tab scrolls into view, and every target is at least 44 px. The end group shows only gold and Friends. The full label goes in `aria-label`.
- **Esc** on any tab other than Dive goes to Dive, as today. Esc never opens the pause menu in the hub.

### 3.2 Tab ids and deep links

| Tab | `MetaTabId` | Change |
|---|---|---|
| Dive | `dive` | kept |
| Vault & Kit | `inventory` | kept |
| Class | `class` | **new**: roster, mastery and the skin picker ([SPEC-0016](0016-list-and-ledger-screens.md)) |
| Sanctuary | `sanctuary` | **renamed** from `skills` |
| Merchants | `merchants` | kept |
| Market | `market` | kept |
| Store | `store` | **new**: cosmetic shop (SPEC-0016) |
| Settings | `settings` | kept |

**Decision: rename `skills` to `sanctuary`.** The id names a skill tree that the UI must not show (port plan §6 decision 2), and every reader of `data-meta-tab="skills"` has to learn that it means the Sanctuary. Only `metaShell.ts`, Gate 11 and the type use it, so the rename is cheap now and gets dearer with every port phase. `skins` stops being a tab. `skillsTab.ts` (dead code) and `skinsTab.ts` are deleted when SPEC-0016 lands its replacements.

**Deep links stay URL-less.** The hub has no router and gets none. A deep link is a call: `enterHub(target)` / `hud.openMetaTab(target)` / `window.__riftide.openMetaTab(target)`, where `target` is a tab id or `{ tab, ... }` with an optional sub-target (`{ tab: 'dive', step: 'party', sub: 'kit' }`, `{ tab: 'dive', sub: 'contracts' }`, `{ tab: 'class', classId, skinId }`, `{ tab: 'store', skinId }`). Old ids are aliases, so saved callers and tests don't break: `hall` → `dive`, `skills` → `sanctuary`, `skins` → `class`.

### 3.3 Dive tab: Party → Map → Dive

- **Step chips** sit beside the Dive banner: **1 Party · 2 Map · 3 Dive**, joined by teal seams. The current chip is paper with `aria-current="step"`. Earlier steps show a check. Each chip has a sub-line with the current pick (hero name; map name; "Ready" or the online queue state). Any chip can be clicked at any time; nothing is locked behind a step.
- **1 Party:** hero picks (the hero switcher), hero art and the hero ledger; under them the queue (Solos / Trios), the Fill squad switch, three squad slots and a strip of worn-kit tiles with **Check kit**. Online, the existing party, invite and ready panel (`diveOnlinePanel.ts`) lives here.
  - **Kit check** is a sub-view of Party: worn-gear rows, belt and Safe Pocket, and the item ledger with readiness (broken slot, overweight, no weapon). It is read-only; **V** or "Open Vault & Kit" goes to the Vault & Kit tab for changes. Esc returns to Party.
- **2 Map:** the map cards and map ledger, replacing the map picker modal. Offline, the sandbox bot allies (0–3) and rivals (0/2/4/6) sit under the cards. Online, a non-leader sees the leader's pick, read-only, as today.
- **3 Dive:** recap rows (Party, Kit, Map, Contracts), each jumping to its step or sub-view, and the dive manifest ledger on the right (map, risk bracket, gear score, kit warnings).
- **Dive button:** one amber `.rc-btn--primary` in the footer on every step, the only amber button on the screen. Offline it launches the raid with the current hero (today's Quick Dive, including `ensureCharterStarterKit()` on an empty kit). Online it is Ready & Queue / Cancel Ready. When the map needs a Verified Raider it is disabled and says why. It keeps the id **`#dive-quick-btn`**; `#dive-launch-btn` goes away.
- **Contracts** open from the **C** prompt or the Contracts recap row. They are a sub-view of the Dive tab: the Dive frame stays (banner, the three step chips, and a footer with V · Vault & Kit and the one amber Dive button), the ListLedgerView fills the space between, and Esc goes back to the step you came from. Esc from Contracts opened on Kit check returns to Party. The screen itself is a ListLedgerView (SPEC-0016). The Merchants tab stops showing contracts; vendor tasks stay there.
- **Keys:** Q / E move between steps (prev / next); Enter on step 3 dives; C opens Contracts; V opens Vault & Kit; Esc closes Contracts or Kit check, then steps back (Dive → Map → Party). Keys are ignored while focus is in a text field. Inside Contracts, Q / E / Enter / R belong to the list; only V (and Esc) stay Dive keys.

### 3.4 Where the step state lives

The current step and sub-view are **view state**, held in a pure `DiveFlow` value owned by `MetaHubShell`, not in `MetaSnapshot`. The snapshot is game state that the backend owns and the online backend syncs; which chip is highlighted is neither. The picks themselves (hero, map, fill, bots, queue ready) already live in the snapshot and stay there, so the steps only navigate and never hold a choice of their own. The flow survives tab switches and resets on a full page load.

- First entry to the hub and **Return to Sanctuary** from the settlement land on **Party · Kit check**, so the player sees what came back before diving again.
- A completed raid that ends in the class picker (first run) keeps today's behaviour.

### 3.5 Sanctuary backdrop

Every hub tab shows the Sanctuary painting (`web/public/ui/bg/guildhall.webp`; the file name is not user-facing and stays, see §8) **un-blurred**, behind a `--rc-veil-left` / `--rc-veil-bottom` gradient on the UI side only. List + ledger screens take at most 55 % of the width so the hall shows (ART_DIRECTION §2 Scenery). The `data-scene="hub"` 34 % opacity wash goes away; dense tabs (Vault & Kit) use the veil instead. No `filter: blur` and no `backdrop-filter`.

### 3.6 No-guild copy pass

| Where | Today | After |
|---|---|---|
| `metaShell.ts` brand plate | `GUILDHALL` | `Sanctuary` |
| `metaShell.ts` backdrop class, comment | `scene-guildhall`, "Guildhall interior" | `scene-sanctuary`, "Sanctuary" |
| `art.ts` key | `UI_ART.bgGuildhall` | `UI_ART.bgSanctuary` (same file) |
| `hud.ts:481` pause button | `Guildhall / Class` | `Return to Sanctuary` (id `#pause-mainmenu-btn` kept) |
| `hud.ts:818`, `main.ts:2767` comments | "Guildhall" | "Sanctuary" |
| `settlementView.ts:176` | `Return to Hall` | `Return to Sanctuary` (id `#settle-hall-btn` kept) |
| `socialAndDebugModals.ts:163` friend status | `HALL` | `SANCTUARY` |
| `skinsCatalog.ts:45` lore | "…sworn delvers of the Guildhall." | "…sworn raiders of the Sanctuary." |
| `poses/items.json:165` item text | "A guild's seal from before the Charter." | "A ward seal from before the Charter." |
| CSS comments: `aaaTheme.css`, `aaaThemeMenus.css`, `artTheme.css`, `artThemeLobby.css` | "Guildhall" | "Sanctuary" (these rules are deleted in phase 8 anyway) |

## 4. Rules & tunables (sim)

No sim rules. This is client presentation and navigation only (AGENTS.md principle 1); no new backend calls.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Tab list | `web/src/ui/meta/hubNav.ts` · `HUB_TABS` | 8 tabs, order above | fixed order | id, label, short label, icon |
| Compact nav breakpoint | `web/src/ui/riftcut/controls.css` · `.rc-topnav--compact` | `max-width: 900px` or `.rc-touch` | — | short labels, icons, scroll-snap |
| Hub UI width on list screens | `web/src/ui/riftcut/surfaces.css` · `--rc-hub-ui-w` | 55 % | 45–60 % | the scene shows in the rest |
| Step chips | `web/src/ui/meta/diveFlow.ts` · `DIVE_STEPS` | `party`, `map`, `dive` | fixed | sub-views: `kit` (under party), `contracts` |

Events: none. Badges and step sub-lines read existing `MetaSnapshot` fields (`contracts`, `save.scoutDispatch`, `market.mailbox`, `invites`, `friendRequestsIn`).

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Change tab | Banner slams in from the left (220 ms), shards settle 60 ms later; reduced motion: fade | Not needed: UI sounds are out of scope (SPEC-0011) | None | Paper current tab; banner title | None |
| Change step | Chip turns paper, the seam to it draws (150 ms); content cross-fades (120 ms) | Not needed (as above) | None | Previous chip gets a check; footer prompts update | None |
| Open Contracts / Kit check | Content cross-fades; Dive tab stays current | Not needed | None | Footer shows Esc · Back | None |
| Dive pressed | Button presses (ink shadow collapses 2 px) | Not needed here: the deploy veil (SPEC-0014) owns the launch cue | Hands over to the deploy veil (SPEC-0014) | Online: label flips to Cancel Ready | None |
| Dive refused | Button stays disabled | Not needed | None | Reason under the button ("Verified Raider required") | None |

## 6. Acceptance criteria

1. **AC-1** — Given `HUB_TABS`, when read, then the ids are `dive, inventory, class, sanctuary, merchants, market, store, settings` in that order, each with a label and a short label, and no label contains "guild", "Locker" or "skill". → `web/tests/hubNav.spec.ts` (new, Vitest)
2. **AC-2** — Given a legacy id `hall`, `skills` or `skins`, when `normalizeMetaTab()` runs, then it returns `dive`, `sanctuary` or `class`. → `hubNav.spec.ts`
3. **AC-3** — Given a snapshot with 2 completed unclaimed contracts, a finished scout mission and 3 mailbox entries, when `hubBadges(snap, now)` runs, then Dive = 2, Sanctuary = 1, Market = 3 and every other tab = 0. → `hubNav.spec.ts`
4. **AC-4** — Given `DiveFlow` at Party, when next, next, next, then the step is Party → Map → Dive → Dive (no wrap); when `back` from Contracts opened on Map, then it is Map; when `back` from Kit check, then it is Party. → `web/tests/diveFlow.spec.ts` (new, Vitest)
5. **AC-5** — Given a settlement, when Return to Sanctuary is pressed, then the hub shows the Dive tab at Party · Kit check. → `diveFlow.spec.ts` (the `afterSettlement()` transition) and Gate 11 (`#settle-hall-btn`, then the kit check is visible)
6. **AC-6** — Given 1920×1080, 1280×720 and 844×390 `?touch=1`, when the hub opens, then all eight `.meta-nav-btn[data-meta-tab]` are present, none overlap, at 1280 they sit on one line, at touch each is ≥ 44 px tall and shows its short label. → `web/tests/visual.spec.ts` Gate 11 (updated in the same PR: tab loop uses the new ids, Contracts reached from Dive, not `#merchants-contracts-btn`)
7. **AC-7** — Given any Dive step, when the page renders, then exactly one `.rc-btn--primary` exists and it is `#dive-quick-btn`; offline, clicking it starts a raid. → Gate 6 / Gate 11 (existing `#dive-quick-btn` flows)
8. **AC-8** — Given the repo, when user-facing strings are scanned (string literals and template text in `web/src/**/*.ts`, `web/*.html`, and `text`/`name`/`lore` fields in `poses/*.json`), then none matches `/guild/i`. Asset paths (`bg/guildhall.webp`) and `web/tools/ui_art_manifest.json` generation prompts are allow-listed by path. → `web/tests/noGuildCopy.spec.ts` (new, Vitest)
9. **AC-9** — Given any hub tab at 1280×720, when computed styles are read, then the backdrop layer has no `filter` or `backdrop-filter` and its opacity is 1. → Gate 11

## 7. Test plan

- Impact areas (`make test-plan`): `web-visual-ui` (hub DOM, CSS, Gate 11), `web-meta` only if `meta/types.ts` changes for the `MetaTabId` rename, `poses` for the one item text (data-only; no tunable changes, so no replay hash change).
- New tests: `hubNav.spec.ts`, `diveFlow.spec.ts`, `noGuildCopy.spec.ts` (all Vitest in node: the tab model and flow are pure modules so they need no DOM). Updated: Gate 11.
- Playtest script:
  1. Open the hub at 1280×720 and click through all eight tabs. Check that the scene shows behind each.
  2. On Dive, go Party → Check kit → Esc → Map → pick a map → Dive recap → C (Contracts) → Esc. You should land back on the recap.
  3. Press Dive from Party without visiting Map. The raid starts on the active map.
  4. Extract, press Return to Sanctuary, and check you land on the kit check.
  5. Repeat 1 at 844×390 `?touch=1`: the nav scrolls, labels are short, nothing is under 44 px.

## 8. Out of scope / open questions

- [ ] **Pablo:** rename `web/public/ui/bg/guildhall.webp` to `sanctuary.webp`? It is not user-facing, the prototype assets are byte-identical to `web/public/ui`, and the art manifest id is `bg_guildhall`. Default: keep the file name, rename only the TS key.
  - Default taken: kept `guildhall.webp`; renamed only the TS key to `UI_ART.bgSanctuary`.
- [ ] **Pablo:** the art manifest prompts (`ui_art_manifest.json`) describe a "guild emblem" and "Guildhall". They are generation prompts, not copy. Rewrite them the next time that art is regenerated?
  - Default taken: prompts unchanged. `web/tools/ui_art_manifest.json` is allow-listed in the no-guild test (it is not user-facing copy).
- [ ] **Haran:** should the online party panel move whole into Party, or split (account and server into the Offline/Online pill, party into Party)? Default: move whole; split later.
  - Default taken: the online party panel moves whole into Party (it sits in the side column).
- Online party and invite flow redesign, Quick Dive from outside the Dive tab, and contract tracking (the prototype's **T · Track**) are out of scope.
- Class, Store, Contracts, Sanctuary, Merchants, Market and Settings screen content is [SPEC-0016](0016-list-and-ledger-screens.md).

## 9. Changelog

- 2026-12-11 — Draft, from the port plan phase 1 and Pablo's decisions of 2026-12-11.
- 2026-12-11 — Phase 1 implementation. Open questions answered with the defaults above, for Pablo to check. Notes: the compact nav is the kit class `.rc-topnav--compact`, set by the shell for `?touch=1` or a width of 900 px or less. Page classes use the `hub-` prefix. The Class tab temporarily mounts the existing skins view and Store is a placeholder, until SPEC-0016. On touch, the Class overview button is hidden (use the Class tab) and the ledger keeps the head and the blurb.
- 2026-12-11: review fix: at ≤ 1400 px the callsign also drops; Pablo to check. (Implemented at ≤ 1440 px, because with the pill and callsign shown the bar overflows between 1401 and 1440 px.) Also: Esc from Contracts opened on Kit check returns to Party (§3.3); the online panel shows on Party and on Party · Kit check (§3.3); list screens use only the side and bottom veils, and only Vault & Kit adds the flat veil (§3.5).
- 2026-12-11: review fix: Contracts is drawn inside the Dive frame, so the step chips, V and the amber Dive button stay (AC-7); Gate 11 checks that Contracts has exactly one primary button. Inside Contracts, only V is a Dive key.
