# SPEC-0016: List and ledger screens

| Field | Value |
|---|---|
| Status | Draft |
| Owner | Pablo |
| Reviewers | Haran |
| Created | 2026-12-11 |
| GDD sections | §3.4 (planned, not shown), §6.1 Class Mastery, §6.2 The Sanctuary, §8.2 Fair Monetization |
| Tracking | [Port plan](../ui-riftcut-port-plan.md) phase 3 · prototype [`riftcut-d2/shared/keystone.html`](../ui-open-design/prototype/riftcut-d2/shared/keystone.html), [`lobby/`](../ui-open-design/prototype/riftcut-d2/lobby/DESIGN_NOTES.md) · depends on [SPEC-0011](0011-ui-tokens-and-rarity-language.md), [SPEC-0012](0012-item-slot-component.md), [SPEC-0015](0015-hub-shell-and-dive-flow.md) |

## 1. Problem

Every hub screen is built its own way. Sanctuary is a grid of station cards ([`sanctuaryTab.ts`](../../web/src/ui/meta/sanctuaryTab.ts)), Merchants and Market are pill strips over tables ([`merchantsTab.ts`](../../web/src/ui/meta/merchantsTab.ts) 512 lines, [`marketTab.ts`](../../web/src/ui/meta/marketTab.ts) 557), Contracts hide inside Merchants, and skins live in a Locker tab ([`skinsTab.ts`](../../web/src/ui/meta/skinsTab.ts)). Nothing tells the player at a glance what they can afford, and each screen has its own buttons and keys.

The Locker also **sells skins for gold**: `unlockSkin()` in [`localBackend.ts`](../../web/src/meta/localBackend.ts) takes `unlockGold` (220 g or 350 g). GDD §8.2 says the Cosmetic Shop is never paid in gold. Pablo (2026-12-11): skins are equipped in **Class** and bought in **Store**; the Locker goes; no passive tree on screen; Store prices are a placeholder until pricing is decided.

## 2. References

| Source | What we take | What we skip |
|---|---|---|
| **Riftcut keystone** ([`keystone.html`](../ui-open-design/prototype/riftcut-d2/shared/keystone.html)) | The one layout: rows on the left with the title coloured by state, a paper ledger on the right, cost chits under the list, a prompt footer with Q / E paging and a specific verb on Enter. | Its sample numbers. Costs come from `meta/rules.ts` and the catalog. |
| **Hades II menus** (via ART_DIRECTION P3–P9) | State is a title colour, costs are objects, reading text lives on the light pane, every action is in the footer. | Its art, names and layout proportions. |
| **Fortnite / Valorant stores** | Cosmetic previews on the hero, "owned" shown in place, no stat lines. | Timed rotations, bundles and currency packs: nothing in the GDD asks for them. |

## 3. Player-facing behaviour

### 3.1 ListLedgerView (shared)

One component, `web/src/ui/riftcut/listLedgerView.ts`, draws every screen below from a plain model. A screen only builds the model and handles the verb.

- **Layout:** one shard banner (cobalt) with optional sub-tabs (`.rc-tabs`); a list of `.rc-row`s on the left; a `.rc-ledger` paper pane on the right; cost chits (`.rc-costs`) or an aux block under the list; the prompt footer (`.rc-prompts`) at the bottom. The UI takes at most 55 % of the width (SPEC-0015 §3.5).
- **Row state** is the title colour plus a badge glyph (SPEC-0011): `ok` teal ▲ (can do it), `short` coral ✕ (can't afford, or a requirement is missing), `maxed` brass (done / owned), `locked` muted with a lock (not available yet; the meta line says why). Rows have a plate tile (SPEC-0012), a title, a meta line and an aside (price, tier pips, mastery).
- **Ledger:** stamp, kicker, title, body, facts list, optional bar, flavour line. It cross-fades on selection change (120 ms).
- **Cost chits:** name, icon, the amount needed, "have N" under it. A short chit is coral with a corner cut. They come from the model; the view never computes a price.
- **Prompt footer:** Q · Prev / E · Next on the left; on the right Enter · *verb* (teal when allowed, coral when refused, disabled when not applicable), any extra screen keys, and Esc · Back.
- **Keys:** Q / ArrowUp = previous row, E / ArrowDown = next (both wrap); Enter = the verb on the selected row; Esc = close a sub-view, else the shell's back (to Dive). Keys are ignored while focus is in a text field, while the Settings rebind capture is listening (the capture also stops when Settings is hidden), and while a hub modal (Account, Friends, Debug) is open.
- **Typing fields:** a number field (Market price, quantity) or the search field is never re-created while it has focus. It keeps the text the player typed (an empty field stays empty, "12" can grow to "120"); the number the backend gets is clamped when the action runs, and the field shows the clamped value when it loses focus.
- **Refusal:** pressing Enter on a refused row shakes the short chit once and shows the backend's error in the notice bar. The view never decides the outcome: the verb calls the backend and the next snapshot redraws.
- **Touch (844×390 `?touch=1`):** rows are at least 44 px. Tap selects; tapping the selected row again, or the Enter prompt (shown as a 44 px button), confirms. The list scrolls; the ledger and chits stay in view beside it. Q / E prompts are hidden on touch.
- **Accessibility:** the list is a `listbox` with `aria-selected` rows; the ledger is `aria-live="polite"`. Settings rows hold live controls, so they are not options: the kit's `.is-selected` marks the selected row and no `aria-selected` is set.

### 3.2 Screens

| Screen | Sub-tabs | Rows | Ledger | Chits / aux | Enter verb → backend |
|---|---|---|---|---|---|
| **Sanctuary** (keystone) | Stations · Scavengers | The 6 GDD §6.2 stations, tier pips, next-tier gold | Benefit now, next tier, flavour | Upgrade cost (gold today) | *Build* / *Upgrade* → `upgradeHideoutStation(id)` · maxed: none |
| Sanctuary · Scavengers | | Scout Roost 2 h / 8 h, or the running mission with its time left | What a mission returns | — | *Dispatch* → `dispatchScoutMission(2\|8)` · *Claim* → `claimScoutMission()` |
| **Merchants** | the 4 vendors in `poses/merchants.json`; per vendor Buy · Sell · Barter · Repair · Tasks | Stock, sellable items, barters, damaged gear, vendor tasks | Item ledger (SPEC-0012), class-level requirement for requisitions | Price / barter inputs, "have N" | *Buy* `buyFromMerchant` · *Sell* `sellToMerchant` · *Barter* `barterWithMerchant` · *Repair* `repairWithMerchant` · *Accept* / *Claim* `acceptVendorTask` / `claimVendorTask` |
| **Market** | Browse · Sell · My listings · Mailbox | Listings, Extracted stash items, own listings, mail | Item ledger, tax and listing slots from the Trade Post tier | Price chit | *Buy* `buyMarketListing` · *List* `listStashItem` · *Cancel* `cancelMarketListing` · *Claim all* `claimMarketMailbox` |
| **Contracts** (sub-view of Dive, SPEC-0015) | Daily · Weekly (`def.cadence`) | `snap.contracts`: title, progress n/target | Objective, vendor, reward (gold, rep) | Reward chits | *Accept* `acceptContract` · *Claim* `claimContract` · **R** *Reroll* `rerollDailyContract` (once a day, from `rerollUsedToday`) |
| **Class** | — | §3.3 | §3.3 | Skin picker | §3.3 |
| **Store** | Hero skins · Weapon skins & VFX | §3.4 | §3.4 | Price chit | §3.4 |
| **Settings** | Keybinds · Audio · Graphics & camera · Accessibility (today's four cards) | One row per setting | What it does | — | Restyle only: same controls and `updateSettings` / `resetSettings` calls as today |

Merchants' Scrap stays as a Sell-tab action (`scrapItem`), on key **S**, and takes two presses: the first arms it (the prompt reads "S · Confirm scrap" in coral) for 3 s or until the selection, tab or screen changes; the second scraps. The Sell tab also lists worn gear as scrap-only rows (the backend does not sell worn items: "Unequip an item before selling it"). **Repair** stays as a sub-tab but is an empty ledger ("Gear doesn't wear out. Lives only drop when you fall (GDD §4.3).") because gear has Death-Only Lives and `repairWithMerchant` always refuses. Market Browse has a search field (`#market-search-input`) that filters listings by item name. Contracts leave Merchants (`#merchants-contracts-btn` goes away, SPEC-0015).

### 3.3 Class

- **Rows:** the three classes (`snap.save.classes`), each with its tile, role, "Mastery n / 20", XP to next and the equipped skin. The active hero has a ★ badge.
- **Ledger:** mastery XP bar, "Abilities are fixed from level 1", where XP comes from (GDD §6.1), the equipped skin, and the **unlock track**: Lv 5 / 10 / 15 Uncommon / Magic / Rare weapon requisitions at the Armory (from the catalog's `requisitions[].minClassLevel`), even levels: caches and emblems, Lv 20: Mastery skin and Mastery weapon skin. Reached steps get a check, the rest a lock.
- **Enter:** *Make active* → `switchHeroClass(id)`; disabled on the active hero.
- **Skin picker** (aux, under the list): the selected hero's skins as portrait tiles washed in the skin's palette with a two-colour swatch, plus "Equipped: name" and "Looks only · zero stats".
  - Owned skin: a toggle (`aria-pressed`). Tap or Enter while focused equips it → `equipSkin(id)`, one per hero, ✓ badge. Toast: "Equipped *name* · looks only, zero stats."
  - Locked skin: a lock badge and how to get it: **In the Store** (opens the Store with that skin selected, SPEC-0015 deep link), **Class Lv 20 mastery · earn only**, **Season prestige · earn only** (these two toast; never a shop link).
  - Touch: tiles are 46 px with captions dropped; names in `aria-label`.
- **No passive tree.** Nothing on the Class screen, or anywhere else, mentions a passive or skill tree (port plan §6 decision 2).

### 3.4 Store

- **Hero skins** grouped by class header. Each skin's source decides its row: `store` not owned → teal, price chit, *Buy*; owned → brass, "Owned · equip in Class"; `mastery` / `prestige` → locked, "Earn in game", never a price or a Buy prompt. Starter skins are owned from the start and show as owned.
- **Weapon skins & VFX** lists catalog entries of those kinds. The catalog has none today, so the tab shows an empty ledger: "Nothing on the shelf yet." No sample items ship.
- **Ledger:** the skin previewed on the hero art (palette tint and swatches), Look / Stats: none / Get it, and the no-P2W line: "Cosmetic only. Riftide never sells gold, gear or power."
- **Price chit:** a placeholder premium chit "— · price TBD" with a tag glyph, **never gold** and never the gold coin, until pricing is decided.
- **Enter:** *Buy* → `purchaseCosmetic(id)` (new, §4). On an owned hero skin, Enter → Class with that hero and skin selected.

## 4. Rules & tunables (meta backend)

No `combat_core` rules: skins have zero stats and the sim never reads ownership. The rules below are the meta backend's, which owns economy state (AGENTS.md principle 1). The UI only shows what the backend returns.

**Backend calls.** Verified in `web/src/meta/types.ts` (`MetaBackend`):

| Call | Status | Change |
|---|---|---|
| `upgradeHideoutStation`, `dispatchScoutMission`, `claimScoutMission`, `buyFromMerchant`, `sellToMerchant`, `barterWithMerchant`, `repairWithMerchant`, `scrapItem`, `acceptVendorTask`, `claimVendorTask`, `acceptContract`, `claimContract`, `rerollDailyContract`, `buyMarketListing`, `listStashItem`, `cancelMarketListing`, `claimMarketMailbox`, `switchHeroClass`, `updateSettings`, `resetSettings` | exist | none |
| `equipSkin(skinId)` | exists | refusal text changes from "Unlock *name* (*n*g)" to how to get it |
| `unlockSkin(skinId)` | exists, **spends gold** | **removed**: violates GDD §8.2. `OnlineMetaBackend` delegates both skin calls to its local mirror; the delegation goes with it |
| `purchaseCosmetic(id)` | **new** | Refuses `mastery` / `prestige` / unknown ids and already-owned items. Offline sandbox: grants the item (no currency) so the flow can be tested. Online: refuses with "The Store opens later." until a payment path exists. Never touches `save.gold` |
| Class unlock-track data | partial | weapon requisitions exist in the catalog; even-level caches and the Lv 20 Mastery skin do not (§8) |

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Skin source | `web/src/meta/skinsCatalog.ts` · `CosmeticSkinDef.source` (new) | `starter` where `unlockGold` is 0 today, `store` where it is 220 / 350 | `starter \| store \| mastery \| prestige` | `unlockGold` is deleted; `DEFAULT_UNLOCKED_SKINS` derives from `source === 'starter'` |
| Store price | `skinsCatalog.ts` · `price` (new) | `null` → "— · price TBD" | `null` until Pablo sets pricing | Never gold |
| Row tunables | `web/src/ui/riftcut/surfaces.css` · `.rc-row` min-height | 62 px (1080p), 52 px (720p), 44 px (touch) | ≥ 44 px on touch | from the keystone |

Events: none.

## 5. Feel matrix

| Phase | Animation | SFX | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Select row | Row slides 6 px right, teal seam draws down its left edge (150 ms); ledger cross-fades (120 ms); reduced motion: fade only | Not needed: UI sounds are out of scope (SPEC-0011) | None | Footer verb and tone update | None |
| Confirm (allowed) | Row title flips state colour; chit "have" numbers update from the next snapshot | Not needed (as above) | None | Notice bar: backend toast | None |
| Confirm (refused) | Short chit shakes once (coral) | Not needed | None | Notice bar: backend error | None (touch: no vibration; out of scope) |
| Equip skin | Tile gains ✓, previous loses it; hero art re-tints | Not needed | None | Toast "Equipped … · zero stats" | None |
| Store preview | Hero art cross-fades to the skin's tint | Not needed | None | Price chit or "Owned · equip in Class" | None |

## 6. Acceptance criteria

1. **AC-1** — Given a ListLedger model with 5 rows at index 4, when `next` runs, then the index is 0; at 0, `prev` gives 4. → `web/tests/listLedger.spec.ts` (new, Vitest, pure model)
2. **AC-2** — Given a row in state `short`, when the model is built, then its verb prompt has tone `coral` and its chits are marked short; `maxed` rows have no enabled verb. → `listLedger.spec.ts`
3. **AC-3** — Given focus in a text input, when Q, E or Enter is pressed, then the selection and backend are untouched. → `listLedger.spec.ts` (the key filter is a pure function)
4. **AC-4** — Given each station tier and the player's gold, when the Sanctuary model is built, then the row state and chit match `hideoutStationUpgradeCost()` and the station's max tier. → `listLedger.spec.ts`
5. **AC-5** — Given any skin, when `purchaseCosmetic` runs, then `save.gold` is unchanged; a `mastery` or `prestige` skin is refused; online, every purchase is refused. → `web/tests/epic7_skins_ui.spec.ts` (updated: the "unlock deducts 350 g" case is replaced)
6. **AC-6** — Given the Store model, when built from the catalog, then no `mastery` / `prestige` row has a price or a Buy verb, and no price chit uses gold. → `web/tests/storeModel.spec.ts` (new)
7. **AC-7** — Given an owned skin, when `equipSkin` runs, then `equippedSkins[class]` changes and `stats` (gear score, damage, armour) are identical. A not-owned skin is refused with a "how to get it" message. → `epic7_skins_ui.spec.ts`
8. **AC-8** — Given the Class model, when built, then it includes the unlock track and no string matching `/passive|skill tree/i`. → `listLedger.spec.ts`
9. **AC-9** — Given 1920×1080, 1280×720 and 844×390 `?touch=1`, when Sanctuary, Merchants, Market, Contracts, Class, Store and Settings open, then the list, ledger and footer don't overlap, touch rows are ≥ 44 px, no text is under 12 px, and Class → equip Crimson Oathbreaker shows the ✓. → `web/tests/visual.spec.ts` Gate 11 (replaces the `#skins-primary-action-btn` step)

## 7. Test plan

- Impact areas (`make test-plan`): `web-visual-ui` (every hub tab, Gate 11), `web-meta` (`skinsCatalog.ts`, `localBackend.ts`, `onlineBackend.ts`, `types.ts` for `purchaseCosmetic`).
- New tests: `listLedger.spec.ts`, `storeModel.spec.ts`. Updated: `epic7_skins_ui.spec.ts`, Gate 11.
- Each screen ships in its own PR on the shared view; the keystone (Sanctuary) goes first.
- Playtest script:
  1. Sanctuary: Q / E through the stations, upgrade one you can afford, press Enter on one you can't. The chit should shake and the error show.
  2. Class: switch hero with Enter, equip each owned skin, then dive and check the hero's tint in the raid.
  3. Click a Store-locked skin in Class. The Store should open on it. Check that gold is unchanged after Buy (offline).
  4. Market and Merchants: buy, sell and claim mail once each with keys only.
  5. Repeat 1–3 at 844×390 `?touch=1` with taps only.

## 8. Out of scope / open questions

- [ ] **Pablo:** Store pricing and payment (currency, platform store, Season Pack overlap with GDD §8.2 pillar 1). Until decided, the chit reads "— · price TBD" and online purchases are refused.
  - Default taken (2026-12-11): the chit reads "— · price TBD" with a tag glyph, never gold; online purchases are refused with "The Store opens later."
- [ ] **Pablo:** the catalog has no Lv 20 Mastery skins, prestige skins, weapon skins or VFX packs. Who authors them, and should the Class unlock track show the Lv 20 skin by name before it exists? Default: "Mastery skin (coming)".
  - Default taken (2026-12-11): the Lv 20 track step reads "Mastery skin (coming)". No new catalog items. If a `mastery` skin exists for the class, the step shows its name.
- [ ] **Pablo:** the two `store` skins per class (220 g / 350 g today): stay in the Store, or become starter / earned so the Store opens with only new items?
  - Default taken (2026-12-11): the 220 g / 350 g skins stay in the Store (`source: 'store'`), now with no gold price. Starter skins (`unlockGold` 0 before) are `source: 'starter'`.
- [ ] **Haran:** GDD §6.2 says stations cost gold plus valuables / trophies; `hideoutStationUpgradeCost()` returns gold only. The chits show what the rules return; adding the valuables cost is a meta-rules change for its own spec.
  - Default taken (2026-12-11): station chits show gold only, what `hideoutStationUpgradeCost()` returns.
- [ ] **Haran:** even-level caches and class emblems (GDD §6.1) have no data. Leave them out of the track until they do?
  - Default taken (2026-12-11): even-level caches and emblems stay out of the unlock track until they have data.
- [ ] **Pablo:** who owns skins online? The server does not own skins yet, so the client cannot tell a real online unlock from a skin granted in the offline sandbox.
  - Default taken (2026-12-11): online, ownership = starter skins only. `equipSkin` online refuses any non-starter skin with its "how to get it" text, and the online snapshot lists only starter skins as unlocked. Skins granted offline stay in the local save and show again offline.
- Not verified: whether the online server persists `unlocked_skins` / equipped skins (the DB column exists per `epic9_economy_roster.spec.ts`, but `OnlineMetaBackend` skin calls only delegate to the local mirror).
- Contract tracking (prototype **T · Track**) and vendor dialogue beats are out of scope. Market search is a plain name filter; sort and category filters are out of scope.

## 9. Changelog

- 2026-12-11 — Draft, from the port plan phase 3 and Pablo's decisions of 2026-12-11.
- 2026-12-11 — Models + backend slice. Open questions answered with defaults, for Pablo to check: (1) price chit "— · price TBD", online purchases refused; (2) Lv 20 step "Mastery skin (coming)", no new catalog items; (3) the 220 g / 350 g skins stay in the Store (`source: 'store'`, no gold price); (4) station chits show gold only; (5) even-level caches and emblems left out of the unlock track. Built: `listLedgerModel.ts`, `listLedgerView.ts`, `listLedger.css`, the Sanctuary / Class / Store models, `CosmeticSkinDef.source` and `price: null`, `purchaseCosmetic`; `unlockSkin` removed. Note: a Class row is `maxed` (brass, verb disabled) for the active hero and `ok` for the others; the prototype used the reverse.
- 2026-12-11: review fixes. Old saves keep skins bought with gold (no refund). Online ownership = starter skins only until the server owns skins (default; Pablo to check).
- 2026-12-11: second review fixes. Defaults for Pablo to check: (1) **Repair** stays as a sub-tab but shows an empty ledger "Gear doesn't wear out. Lives only drop when you fall (GDD §4.3)." with no per-row verbs, because `localRepairWithMerchant` always refuses under Death-Only Lives; drop the sub-tab instead? (2) **Scrap** is two presses (S arms for 3 s, S again scraps) and worn gear shows in Sell as scrap-only rows. (3) Market Browse has a name search again (`#market-search-input`); keys are ignored while typing, Esc clears it. (4) A Store → Class link focuses the named skin tile in the picker. Also: ledger keys stand down behind hub modals; number fields keep what you type; the suggested listing price (1.15×, min 10) lives in `web/src/meta/marketRules.ts`, and the stack payout and the Vault-capacity count in `web/src/meta/merchantRules.ts`, so the UI computes nothing; Settings rows use `.is-selected`; the banner slams once per title instead of on every redraw.
