# Child brief template

Fill in every `<...>`. Remove a section only if it does not apply. The child knows nothing except this brief.

```markdown
You implement one slice of <SPEC-ID> (<spec title>) in <repo>. A master thread coordinates the slices. Report back to it, not to the user.

## Source of truth
- Spec: `<path on origin/main, or "branch X, PR #N (not merged)">`. Read §<sections> and the ACs listed below.
- Design doc / GDD sections: <paths and sections>.
- Earlier PRs for this spec: <#N: what it did; read its body with `gh pr view N`>.
- Verified state (checked by the master on <date>): <facts from the preflight, e.g. "tunable X does not exist yet", "clip Y is in the GLBs">.

## Your slice: <slice name> (branch `<branch>`, from `<base>`)
| AC | What to build | Where | Test to add or change |
|---|---|---|---|
| AC-<n> | <behaviour> | <files/modules> | <test file and case> |

Out of scope: <ACs owned by other slices or by the user>. If you need a change there, stop and report it.

## Other slices in flight
<slice, branch, files it touches>. Avoid editing these files. If you must, keep the change small and report it.

## Rules
- Read `AGENTS.md` and `CLAUDE.md` first and follow them.
- Branch from freshly fetched `<base>`. Never push to `main`. Commit WIP after each green step. Push your branch when you finish.
- Do **not** run the full test suite. The master runs one combined pass at the end. Compile, and run only the fast tests for the files you changed.
- Do not open a PR. The master opens it after the combined test and the review.
- Keep files under <N> lines. Put new logic in modules.
- <repo-specific rules from the repo reference>
- Commits end with `<co-author line>`.

## Report to the master
- Branch and head SHA.
- For each AC: done, partial (what is missing), or blocked (why).
- Files changed, and the tests you added or changed.
- Commands you ran, with their exit codes.
- Found: problems outside your slice.
```

## Review brief (for the Opus reviewer)

```markdown
Review branch `<branch>` (`git diff origin/main...<branch>`) in <repo>. It implements <SPEC-ID> <AC ids>: <one line each>. Spec: `<path>`.
Test results so far: <commands and exit codes>.
Report, in order of severity, with file:line:
1. Correctness bugs and determinism risks.
2. Tests that do not prove the AC they claim.
3. Violations of AGENTS.md / CLAUDE.md.
Do not edit the branch.
```
