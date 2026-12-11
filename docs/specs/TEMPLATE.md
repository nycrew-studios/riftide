# SPEC-NNNN — <Title>

| Field | Value |
|---|---|
| Status | Draft · Review · Accepted · Implementing · Shipped · Superseded |
| Owner | <name> |
| Reviewers | <names> |
| Created | YYYY-MM-DD |
| GDD sections | e.g. §3.3, §4.1 (or "none") |
| Tracking | issue / PR links, filled in as they exist |

## 1. Problem

What a player notices today, in one paragraph. Quote the playtest note if there is one.

## 2. References

How 1–3 other games handle it, and what we take from each. Say what we skip and why.

## 3. Player-facing behaviour

The design written for a reader who has never seen the code. Cover:

- **Who can do it, and when:** preconditions.
- **What the player sees and hears from start to finish:** fill in the [feel matrix](#5-feel-matrix).
- **What ends it:** completion, cancel, and every interrupt.
- **What other players see:** allies, enemies, spectators.

## 4. Rules & tunables (sim)

The deterministic rules `combat_core` implements. List every tunable with its file, key, default, bounds and unit. Times are given in ticks at 60 Hz, with the seconds next to them.

| Tunable | File · key | Default | Bounds | Notes |
|---|---|---|---|---|
| | `poses/raid.json` · `down.x` | | | |

Name the events it emits (e.g. `EV_*`), what each carries, and what the client does with each one.

## 5. Feel matrix

Fill in one row for each phase of the interaction. If a cell is empty, the work isn't done.

| Phase | Animation (self / others see) | SFX (self / others hear, range) | VFX | HUD / prompt | Camera / haptics |
|---|---|---|---|---|---|
| Start | | | | | |
| Loop / channel | | | | | |
| Success | | | | | |
| Interrupted | | | | | |

## 6. Acceptance criteria

Write numbered Given / When / Then statements. Each one should be testable and name the test that proves it.

1. **AC-1** — Given …, when …, then … → `combat_core/tests/<file>` / `web/tests/<file>`

## 7. Test plan

The impact areas this touches, from `make test-plan`, the new tests, and a manual playtest script of three to five steps for the next session.

How each kind of AC is tested is in [`docs/testing/feel-harness.md`](../testing/feel-harness.md):

- **Sim ACs** (rules, timings, outcomes): `web/tests/feel/*.spec.ts`, driven through `Scenario` (`web/tests/feel/scenario.ts`).
- **Presentation ACs** (what a client shows or plays): `web/tests/feel/client_trace.feel.ts`, read from `window.__riftideTrace`.
- **Multiplayer ACs** (every client of a real online raid): `web/tests/feel/multiplayer.feel.ts`, run with `npm run test:feel:mp`.

## 8. Out of scope / open questions

- [ ] Open question, plus who decides it.

## 9. Changelog

- YYYY-MM-DD — Draft.
