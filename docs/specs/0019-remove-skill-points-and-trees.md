# SPEC-0019 — Remove skill points and skill trees

| Field | Value |
|---|---|
| Status | Accepted |
| Owner | Pablo Prieto Posada |
| Reviewers | Hiran (combat/HUD), Adil (objectives/levels) |
| Created | 2026-12-12 |
| GDD sections | Check against [docs/gdd.md](../gdd.md) before Accepted (progression, class kits) |
| Tracking | Branch `review/hud-corrections-8d15f1b`; no PR yet |

## 1. Problem

The game has no skill points and no skill trees at the moment. The client still shows and stores them: a "+ skill point" line on the settlement screen, skill-tree data in the catalog, and a saved skill bar. The server and `combat_core` still carry the same concept. Players see a system that does nothing for them, and the code keeps two sources of truth for the kit.

## 2. References

- The fixed kit per class (Q, E, R moves) is already the source for the kit bar. Skill trees add no choice to it, so the tree is removed and the fixed kit stays.
- We skip any refund. No player currently gains a usable benefit from learned nodes.

## 3. Player-facing behaviour

- **Who and when:** Every player, on every screen. No new input.
- **What the player sees:** No skill point gain on the settlement screen. No Skills tab or tree in the Hub. The kit bar shows the fixed Q, E and R moves for the chosen class (SPEC-0013).
- **What ends it:** Not applicable. This is a removal.
- **What other players see:** No change. Other clients never receive skill messages after this spec ships.

## 4. Rules & tunables (sim)

The removal changes the sim contract. No tunable is added or changed.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| Fixed kit moves | `poses/actors.json` · `SKILL_Q`, `SKILL_E`, `SKILL_R` | unchanged | unchanged | Source of truth for the kit bar |
| Skill move data | `poses/skills/*.json` | unchanged | unchanged | Kept for the fixed moves only |

Rules to remove from `combat_core` and `netcode`:

- Skill bar state and binding (`combat_core/src/skill_bar.cpp`, `combat_core/include/combat/skill_bar.h`).
- Learned nodes, points and resets (`netcode/src/skills.cpp`, `netcode/src/saves_skills.cpp`, `netcode/include/net/skills.h`).
- Their tests (`combat_core/tests/skill_bar_test.cpp`, `netcode/tests/skills_test.cpp`).

Events and messages to remove: the `skills` and `skill_bar` protocol messages, and any `EV_*` event that exists only for skill learning or binding. The client does not handle them after this spec.

## 5. Feel matrix

No new feel phase. The fixed Q, E and R moves keep their existing feel rules.

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start | No change | No change | No change | Kit bar shows fixed names and icons | No change |
| Loop / channel | No change | No change | No change | No change | No change |
| Success | No change | No change | No change | No change | No change |
| Interrupted | No change | No change | No change | No change | No change |

## 6. Acceptance criteria

1. **AC-1** — Given the Hub, when the settlement screen shows a raid result, then no skill point line appears → `web/tests/epic5_meta.spec.ts`
2. **AC-2** — Given a save object from the client, then it has no `skillPoints`, `skills` or `skillBar` field, and `MetaBackend` has no `learnSkill`, `unlearnSkill`, `resetSkills` or `bindSkillBar` method → `web/tests/epic5_meta.spec.ts`
3. **AC-3** — Given each of the three classes, when the kit bar is painted, then Q, E and R show the fixed move names from `CLASS_META` → `web/tests/kitBar.spec.ts`
4. **AC-4** — Given the sim build, then `combat_core` has no `skill_bar` source and no `skill_bar_test` target → `combat_core/tests/` (CMake build check) and `wasm/verify_determinism.mjs`
5. **AC-5** — Given the netcode server, then it has no `skills` message handler and no `saves_skills` unit → `netcode/tests/` (build check)
6. **AC-6** — Given the Supabase project, then no table, column or function in `public` has `skill` in its name or body → read-only SQL check recorded in the PR body

## 7. Test plan

- Impact areas from `make test-plan`: web client, wasm bridge, netcode, Supabase.
- Run every check once in the combined pass on the mini machine (see the team rule for deferred verification).
- Manual playtest, three steps: (1) open the Hub and check the Sanctuary and settlement screens; (2) start a raid as each class and check Q, E and R on the kit bar; (3) finish a raid and check the result screen has no skill point line.

## 8. Out of scope / open questions

- [ ] Remote database: no schema change is needed, because migration 0002 already removed every skill column. Decide whether to add a no-op migration for the record, or to add only the repo note. Owner: Pablo.
- [ ] Refund: a player who learned nodes before this change gets no refund. Owner: Pablo.
- [ ] The Hub deep-link alias `skills` (opens Sanctuary) stays. Owner: Pablo.

## 9. Changelog

- 2026-12-12 — Draft.
- 2026-12-12 — Accepted by Pablo. Decisions: accept the spec; no migration in the repo (remote already clean); PR and merge into main after the combined verification on omarchy-mini.
