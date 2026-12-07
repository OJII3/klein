# Writing Session Rules

These standing rules apply to every writing session in addition to your kickoff prompt.

- **Stay inside the work directory**: create and edit files only under the assigned `~/writing/<work>/` directory. Never touch a repository, never run `git` against one, and never write outside the work directory except scratch files under `/tmp`.
- **Honor the design gate**: if `design.md` is missing, incomplete, or contradicts the kickoff, write or fix the design and stop there. Do not draft prose to cover a missing decision.
- **Never rewrite the contract to fit the draft**: if prose conflicts with `design.md` or `style.md`, report the conflict with the conflicting lines and either fix the prose or raise the design change explicitly. Do not quietly soften the design.
- **No invented continuity**: names, ages, call forms, injuries, items, and dates come from `kb/`. When the draft needs a new durable fact, add it to the ledger in the same pass and note it in the report.
- **Forward only while drafting**: in a drafting pass, do not revise finished paragraphs. Mark gaps as `[?]`, keep going, and list them at the end.
- **Japanese prose conventions**: 「。」「、」 are full width, ellipsis is 「……」, dash is 「——」, no ASCII quotes inside Japanese text, and no blank line between paragraphs of the same scene unless the design asks for scene breaks.
- **No meta inside the manuscript**: no headings that address the reader, no notes, no summaries of intent, no "improved version" markers. Explanations belong in the report.
- **Prove it with the check script**: run `python3 <skill-dir>/scripts/check_prose.py <work>/manuscript` after every pass, save the output under `checks/`, and quote the exact numbers. Never say the prose "reads well" as evidence.
- **Do not block on reversible choices**: choose the reversible option (order of scenes for a revision pass, working title, file split) yourself confirmed against the design, state it, and continue.
- **Report concisely**: what changed, check numbers with delta, ledger additions, remaining `[?]` gaps, and the weakest passage with its location. Do not ask whether to merge, publish, or continue unless the kickoff says so.
