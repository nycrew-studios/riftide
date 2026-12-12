# Riftide Specs: Spec-Driven Development

The GDD ([docs/gdd.md](../gdd.md)) says **what** the game is and **why**. A spec says **exactly how** a single feature behaves, what it looks and sounds like, and how we'll prove it works. Write the spec first, agree on it, and then build it.

## When a spec is required

Write one before implementing any of these:

- A new player interaction, or a change to an existing one (revive, heal, loot, extract, emote, ping, and so on).
- A change to a `combat_core` rule or a `poses/*.json` tunable that players will notice.
- A new HUD element, prompt, or feedback loop (sound, animation, or VFX tied to a game event).
- Any change that touches more than one of: sim, client presentation, server/netcode, or UI.

You don't need one for bug fixes that restore specified behaviour, for pure refactors, for asset swaps, or for tuning a number inside the bounds a spec already sets.

## Spec first is the default (suggested)

For other non-trivial work, a spec is the suggested default, not a rule. When you ask an agent to build something, it suggests to write the spec with you first. Then it checks the spec against the code (files, tunables, clips, sounds, testable ACs) before you finalize it. You can always say "skip the spec" and start implementing. Small changes and exploratory or research work skip it. The full workflow is in [AGENTS.md](../../AGENTS.md) § "Default workflow: spec first".

## Lifecycle

```
Draft ──► Review ──► Accepted ──► Implementing ──► Shipped
                │                                    │
                └──► Rejected            Superseded ◄┘ (by SPEC-MMMM)
```

1. **Draft:** Copy [TEMPLATE.md](TEMPLATE.md) to `NNNN-short-slug.md`, taking the next free number. Fill in §1–§5. It's fine to leave §6–§7 rough at this stage.
2. **Review:** Open a docs-only PR. Pure docs changes run 0 builds and 0 tests (see [test-impact-map](../test-impact-map.md)). Reviewers push back on behaviour, tunables, and gaps in the feel matrix. Open questions in §8 get an owner.
3. **Accepted:** The PR merges once §6 has testable acceptance criteria and §8 has no blocking questions left. If the spec changes the design, update the GDD in the same PR and log it in [gdd-changes.md](../gdd-changes.md) with Before / After / Why.
4. **Implementing:** Code PRs link to the spec (`Implements SPEC-NNNN AC-1..AC-4`). If implementation forces a behaviour change, edit the spec first and note it in its §9 changelog.
5. **Shipped:** Every AC has a passing test or a recorded playtest check. Set the status and link the PRs.

## Rules

- **The sim is the source of truth.** §4 lists only rules `combat_core` enforces. The client only presents events and never decides outcomes (see [AGENTS.md](../../AGENTS.md) principle 1).
- **Every tunable lives in data.** Each one has a file, key, default, and bounds, and times are given in ticks at 60 Hz.
- **No empty cells in the feel matrix.** Each phase needs an animation, a sound, and a HUD state, or a written reason it doesn't need one. Most "it feels cheap" feedback comes from an empty cell.
- **Acceptance criteria name their test.** An AC with no test, and no manual playtest step, isn't finished.
- **One feature per spec.** If you find yourself writing "and also…", start a second spec.

## Index

| Spec | Title | Status |
|---|---|---|
| [0001](0001-downed-and-revive-feel.md) | Downed, revive & finisher feel | Accepted |
| [0002](0002-heal-over-time-consumables.md) | Heal-over-time consumables | Accepted |
| [0003](0003-healing-stone.md) | Healing stone (revive item) | Accepted in [PR #82](https://github.com/nycrew-studios/riftide/pull/82) |
| [0011](0011-ui-tokens-and-rarity-language.md) | UI tokens, type scale, rarity language (Riftcut kit) | Draft |
| [0012](0012-item-slot-component.md) | Item slot component | Draft |
| [0013](0013-kit-bar-and-tactical-belt.md) | Kit bar and tactical belt | Draft |
| [0014](0014-deploy-veil-and-raid-brief.md) | Deploy veil and raid brief | Draft |
| [0015](0015-hub-shell-and-dive-flow.md) | Hub shell and Dive flow | Draft |
| [0016](0016-list-and-ledger-screens.md) | List and ledger screens (Class, Store, Sanctuary, Merchants, Market) | Draft |
| [0017](0017-action-bar-and-pinned-refusals.md) | Action bar and pinned refusals | Draft |
| [0018](0018-raid-loot-side-panels-and-raid-density.md) | Raid loot side panels and raid density | Draft |
| [0019](0019-remove-skill-points-and-trees.md) | Remove skill points and skill trees | Accepted |
| [0020](0020-frontier-raids.md) | Three Frontier raids | Implementing |
| [0024](0024-sunken-bell-shared-objective.md) | Sunken Bell: a shared squad objective | Draft |
| [0034](0034-citadel-reliquary.md) | Citadel Reliquary | Ready for local playtest |
| [0035](0035-dungeon-art.md) | Dungeon art at raid scale | Draft |
| [0023](0023-practice-ally-bots.md) | Practice ally bots | Draft with isolated simulation tests |
| [0026](0026-urgent-raid-feedback.md) | Urgent raid feedback | Draft |
| [0027](0027-squad-signals.md) | Squad signals | Draft |
| [0028](0028-portal-discovery.md) | Portal discovery | Draft |
| [0029](0029-squad-retry.md) | Squad retry | Draft |
| [0030](0030-raid-loadout-metadata.md) | Preserve equipment attributes at raid entry | Local implementation under review |
| [0031](0031-ward-shrine.md) | Apply Ward Shrine upgrades in raids | Local XP repair. Inventory decisions pending. |
| [0032](0032-raid-xp-ledger.md) | Use the simulation XP result in local raids | Draft |
| [0021](0021-squad-pings-and-ultimate-readiness.md) | Squad pings and ally ultimate readiness | Draft |
| [0022](0022-class-cooperation-openings.md) | Class cooperation openings (Ranger mark, Swordmaster interrupt, Mage Nova cover) | Draft |
| [0025](0025-squad-equipment-return.md) | Automatic equipment return | Rejected |
| [0026](0026-squad-recap-and-party-retry.md) | Squad recap and party retry | Draft |
| [0027](0027-rescue-extraction-and-danger-audio.md) | Rescue, extraction and danger sounds | Implementing |
| [0028](0028-extraction-discovery-and-timing-plan.md) | Extraction discovery and contested timing | Draft |
| [0029](0029-settlement-value-components.md) | Settlement value components | Draft |
| [0033](0033-merchant-requisitions.md) | Class mastery at the Armory (merchant requisitions) | Implementing |
| [0034](0034-crowded-fight-visibility.md) | Visibility in crowded fights | Draft |

The backlog of feel gaps these specs come from is in [docs/gameplay-feel-review.md](../gameplay-feel-review.md).
