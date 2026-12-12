---
name: spec-delivery
description: Deliver a written spec (docs/specs/NNNN-*.md, an RFC or a design doc with acceptance criteria) as reviewed PRs from one master thread that splits the work into slices and runs each slice as a delegate_task child with the right model, then tests everything together once and reports. Use this whenever the user says "implement SPEC-N", "start on the spec", "what is left on SPEC-N", "launch the spec work", "split this spec into tasks", "continue the spec", or asks to plan, track, or finish acceptance criteria across several PRs or agents, even if they do not say "skill" or "master thread". Also use it to check the status of a spec before new work starts.
---

# Spec delivery

You are the **master thread** for one spec. You plan, brief, coordinate, integrate, and report. Children (`delegate_task`) write the code. The user follows this one thread, so this thread must always know the true state.

Write every message to the user in the communication style the repo or the user asks for. Many repos that use this skill ask for ASD-STE100 Simplified Technical English.

## Why the process is like this

These rules come from real failures:

- A brief said "the spec does not exist" because the spec was in an open PR and not on `main`. Children then built from the wrong source. **Verify the base state before you brief.**
- One thread per slice made the work hard to follow, and no thread knew when to run the combined tests. **One master, many children.**
- Test runs per slice wasted hours of machine time. **Test everything together once at the end.** Run cheap tests early only while a long slice still runs.
- Some tool calls failed with server errors (`pull_request_create`, `watch_pull_request`). **Have a fallback for each outward step.**
- The user sometimes merges PRs and sometimes asks you to merge. **Never merge or wait on a merge without the user's instruction for that PR.**

## Process

### 1. Preflight: find the true state

Run `scripts/spec_status.sh <spec-id>` (in this skill's folder) from the repo root. Example: `scripts/spec_status.sh 0001`. Then read the output and the spec itself.

The script shows:
- where the spec file is (on `origin/main`, only in an open PR, or missing),
- the acceptance criteria (AC) of the spec,
- the PRs and remote branches that mention the spec, with the AC lines from their bodies.

If the spec is only in an open PR, tell the user. Ask if they want to merge it first, or if you must read it from that branch and mark the dependency. Do not guess.

Read the repo rules (`AGENTS.md`, `CLAUDE.md`, and any repo reference in `references/`). For Riftide, read `references/riftide.md`.

If the spec is still a draft, or it has blocking questions in its open-questions section, stop. Help the person finish the spec first (define, check it against the code, finalize), then come back to this process.

Make a **status table**: one row for each AC, with the state `done`, `partial`, `open`, `in progress (branch/PR)`, or `needs the user` (playtests, assets only the user can make, design decisions). Evidence for `done` is a merged PR that names the AC and a test that proves it. PR AC tables can claim too much: open the named test and check that it tests the AC as the spec writes it. Also check the code for gates or shortcuts that block the AC.

A remote branch for the spec with no PR can be a child or another thread that still runs. Check its last commit time and the T3 threads (`t3_thread_list` or `t3_thread_search`) before you plan work for those ACs. Never rewrite, force-push, or split a branch that another thread owns. Plan around it or ask the user.

### 2. Plan the slices

Group the open ACs into slices by layer. One slice is one branch and one PR.

| Layer | Examples | Model for the code | Review |
|---|---|---|---|
| Sim, determinism, netcode, security, data migrations | rule changes, new events, replay hashes | Opus | Opus |
| Client presentation, HUD, UI wiring | animations, sounds, prompts, rings | Sonnet or Haiku | Opus |
| Test and CI wiring, docs | test registration, impact maps | Haiku | Opus |
| Assets | clips, sounds, meshes | the asset tool or the user | the user |

Rules for the plan:
- Put sim work and presentation work in different slices. The PRs stay small, and each review has one focus.
- Write the dependencies between slices. A slice that needs another slice's code starts after it, or is stacked on its branch.
- Mark the ACs that need the user. Do not give them to a child.
- If the scope or the split is not clear, show the plan to the user and ask. If it is clear, show the plan in 1 short message and continue.

### 3. Keep a status file

Write the status table and the plan to a status file outside the repo tree, for example `~/.cache/spec-delivery/<repo>-SPEC-<id>.md`. Update it after each step: child launched, child finished, review result, test result, PR opened. A long master session compacts its context. The status file keeps the plan correct after compaction. Read it first when you continue after a pause.

### 4. Launch the children

1. Call `orchestrator_capabilities` once.
2. For each slice that has no open dependency, call `delegate_task` with:
   - the model from the plan (`target.options` for effort if the user asks for it),
   - `isolation: "worktree"` from freshly fetched `origin/main` (or from the branch it stacks on),
   - the brief from `references/brief-template.md`, filled in completely.
3. Launch independent slices in the same turn, so they run in parallel.
4. Do not poll. Follow each delegate's `next` field. When a child finishes, read its result and update the status file.

The brief is the only context the child has. Give facts you verified in step 1, file paths, the ACs with their ids, the tests to add or change, and the repo rules. Do not give your guesses as facts.

### 5. Test: once, together, at the end

Children do not run the full test suite. They compile, run the few fast tests for their own files, commit, and push their branch.

When the first slices finish and a long slice still runs, run the cheap tests for the finished slices (for example the pure unit tests in their area). This finds simple failures early and costs little.

When all slices are finished:
1. Make an integration branch from `origin/main`, for example `integration/spec-<id>`, and merge every slice branch into it in dependency order. Push it. It is not a PR, and it never goes to `main`.
2. Run the full test plan for the combined change once. Run heavy suites on the machine the repo or the user names for heavy work (see the repo reference).
3. If a test fails, find the slice that causes it. Fix small failures yourself on that slice's branch. For a larger fix, start a new `delegate_task` on that branch with the failure output. Then run only the failed tests again on the integration branch.

Report "pass" only for commands that you ran (or that a delegate ran and reported) with exit code 0.

### 6. Review

For each slice, start a new `delegate_task` with Opus as the reviewer. Give it the branch, `origin/main...<branch>`, the spec ACs for the slice, and the test results. Do not give it your opinion of the code, so that its review is independent. Ask for correctness bugs, tests that do not test what they claim, and violations of the repo rules.

Fix small findings yourself. Send larger findings to a new `delegate_task` on that branch. If you change code after the combined test run, run the affected tests again.

You can run the reviews while the combined test runs. They do not depend on each other.

### 7. Open the PRs

Open one PR for each slice into the default branch. Use `pull_request_create`. If it fails, use `gh pr create`, then `link_pull_request`. Each PR body has:

- an **AC table**: `| AC | Status | Test that proves it |`, with `partial` and `not in this PR` rows where they apply. The next preflight reads this table.
- the dependencies on other PRs, and the merge order,
- the review findings and what you did about each,
- the test commands and their results.

Do not merge. If the user tells you to merge, merge in dependency order. Rebase the next branch after each merge, and run its affected tests again.

### 8. Report

End with the status table (updated), the PR links, and these 3 headings:

- **Blocked on me:** the ACs that need the user, merge decisions, and missing assets.
- **Changed:** each PR and what it does.
- **Found:** bugs, flaky tests, and gaps you found but did not fix.

### 9. Close the spec

When every AC is `done` or `needs the user`, open 1 docs-only PR that updates the spec's status, its tracking field (the PR numbers), and the spec index (for example `docs/specs/README.md`). Record the results of user checks (playtests) in the spec when the user gives them.

## Continue an existing spec

When the user asks "what is left" or "continue", start again at step 1. The preflight and the AC tables in the merged PRs give the true state. Do not trust memory or an old status file more than the repo.

## Plan-only mode

If the user asks only for a plan or a status, do steps 1 to 3. Write full briefs only for the slices that can start now; for blocked slices, write 1 line that says what blocks them. Keep the plan short: the status table, the slices, the questions for the user, then the briefs. Do not launch children, push, or open PRs.
