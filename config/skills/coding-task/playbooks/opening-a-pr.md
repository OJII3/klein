# Playbook: Opening a PR

Run at the end of every code-changing playbook before reporting completion.

## Steps

1. **Prune comments, docs, and slop in a fresh session**:
   - Unless the diff contains zero code or comment changes (e.g., an isolated prompt/config edit you inspect directly), start a **fresh** `coding_session_start` separate from the implementation session so the author cannot rationalize keeping its own comments or prose.
   - Give it:
     - First line: `Read <skill-dir>/session-rules.md before anything else.`
     - Target branch, base branch, and scope (`git diff <base>...HEAD` and untracked files, excluding generated artifacts, vendored code, lockfiles, and test assertion/log strings).
     - Strict pruning instructions:
       - **Default is delete**: Audit every added or modified comment, doc comment, Markdown doc/section, dead code, unused import/helper, commented-out block, and changelog note. When in doubt, delete it.
       - **Keep only with concrete evidence**:
         1. License/copyright notices and tool directives (`eslint-*`, `oxlint-*`, `@ts-*`, `prettier-ignore`, generated-file markers).
         2. Public API contract doc comments stating constraints types cannot express (units, ranges, `null` semantics, side effects, thrown errors, thread safety)—never restating parameter names or types.
         3. External, platform, protocol, or vendor constraints we cannot change, citing a concrete source/reference. Non-obvious behavior of _our own_ code does **not** qualify.
         4. Links to an issue, RFC, or external spec for a non-representable constraint.
         - Keep Markdown docs only for user-facing usage/API contracts not derivable from code/`--help`, enduring ADRs/design trade-offs not reconstructible from code/git, or runnable examples; delete stray plans, summaries, duplicated lists/tables, and AI slop. Follow any stricter repository rule (e.g., `AGENTS.md`) as well.
       - **Eliminate `MUST KILL` self-explaining comments**: If a comment explains non-obvious behavior of _our own_ code (`IMPORTANT`, `do not remove`, step banners, or workaround excuses), delete it and make the code self-evident within scope (rename, extract, narrow types, or encode the invariant in a test/lint rule). Never reword a deleted comment or slap on a prefix like `Why:` to evade removal. If fixing the symbol is out of scope, delete the comment anyway and report the symbol + suggested fix.
       - **Report**: List deletions per file and quote every kept comment/doc with its keep category (1–4) and verified evidence.
   - Verify the resulting `git diff` yourself before proceeding.
2. **Verify all checks at HEAD**: Run the repository's own verification suite (`bun fmt --check`, `bun run lint`, `bun run typecheck`, `bun test`, `bun run build`, or the target repo's equivalents) and observe passing results. Never rely on earlier runs before final edits.
3. **Check branch and commits**: Ensure changes are on a dedicated feature branch (never committed directly to `main` unless explicitly requested) with small, clean, verifiable commits.
4. **Push and open a ready PR**:
   - From your own shell, push the branch the coding session committed and create a ready-for-review PR (`gh pr create` without `--draft`). Coding sessions run in a sandbox without host credentials, so they cannot push or run `gh`; if you have no shell, ask the user to do this step.
   - Title: `type(scope): subject` naming the key symbol or area when helpful.
   - Body (under 40 lines, omitting empty headings, in this exact order):
     - `## Why` (open with the user's goal)
     - `## What changed`
     - `## Scope`
     - `## Tradeoffs` (only rejected alternatives a reviewer would ask about)
     - `## Blast Radius`
     - `## Verification` (exact commands and observed outcomes)
   - Put long logs, command outputs, or large tables in a PR comment rather than bloating the PR body.
