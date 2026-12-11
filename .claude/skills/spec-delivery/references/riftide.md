# Riftide reference

Read this file when the repo is Riftide (`combat_core/`, `web/`, `docs/specs/`, `docs/gdd.md`).

## Sources of truth
- Specs: `docs/specs/NNNN-*.md` from `docs/specs/TEMPLATE.md`. §5 is the feel matrix, §6 has the ACs, and §7 is the test plan.
- Design: `docs/gdd.md`. Each change needs a dated Before / After / Why entry in `docs/gdd-changes.md` and `make gdd`.
- UI specs (0011 and later) can be in open design PRs. Run the preflight first.

## Testing
- `make test-plan` shows the areas and tests for a change. `make test-changed` runs them (`web/tools/test_impact_run.ts`).
- **Heavy runs go on a heavy-run machine when the person has one** (for Pablo: the linked T3 environment "mini"). This means the full `make test-changed`, `ctest`, WASM builds and Playwright. To run there in T3 Code:
  1. Push the integration branch.
  2. Get the machine's `environmentId` from `t3_environment_links`.
  3. Start a `delegate_task` with `target.environmentId`. Tell it to fetch the branch and run `make test-changed`.

  If there is no such machine, run the combined pass locally, once. Quick single tests always run locally.
- `make sfx` runs when the Makefile or CI changes. It re-encodes every `.ogg` with byte differences. Revert them with `git checkout -- web/public/sfx` and never commit them.
- `npm run test:feel:mp` (the multiplayer feel harness) failed before because of timing. Run it 3 times in a row before you call it green.
- `web/tools/test_impact.ts` must not import relative files. CI runs it with `node --experimental-strip-types`, which cannot resolve extensionless imports.
- New specs must be registered in `web/tools/test_impact.ts`. `tests/testImpact.spec.ts` fails when a spec is not registered.

## Feel harness (`docs/testing/feel-harness.md`)
- Sim ACs: `web/tests/feel/*.spec.ts` with `Scenario` (scripted players, a tick-exact timeline).
- Presentation ACs: `web/tests/feel/client_trace.feel.ts` with `?trace=1` and `window.__riftideTrace`.
- Multiplayer ACs: `web/tests/feel/multiplayer.feel.ts`.
- Each client event needs a presentation in `web/src/trace/eventPresentation.ts`. `tests/feel/coverage.spec.ts` checks this.
- Pin today's behaviour with `// TODO(SPEC-NNNN)`. The PR that implements the spec changes the pinned assertion.

## Code rules
- The deterministic sim is in `combat_core` (C++20). Tunables go in `poses/balance.json`. New sim state must be part of snapshot/restore. `node wasm/verify_determinism.mjs` must pass.
- Files must be under 600 lines. `web/src/main.ts` is already too large, so put new logic in modules.
- Animation clips must exist in the GLBs. Check them before a brief names a clip. New clips are made with the Cascadeur MCP server when it is connected. Otherwise they are a task for the user.
- UI work follows the accepted UI specs in `docs/specs/` (0011 and later). In a raid, keep the centre of the screen clear and put actions above the skill bar.

## People and process
- Commits end with `Co-Authored-By: <model> <noreply@anthropic.com>`. PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Messages to the person use ASD-STE100 Simplified Technical English (see `AGENTS.md` § Communication).
- Merge a PR only when the person tells you to merge it.
- The spec itself is written with the person first (`AGENTS.md` § "Default workflow: spec first"). This skill starts when the spec is accepted, or when the person asks for the status of a spec.
- AC-9-type ACs (playtests) always need the user.
