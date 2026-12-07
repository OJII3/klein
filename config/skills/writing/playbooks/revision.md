# Playbook: Revision

Goal: raise an existing draft without flattening its voice. Three passes, in this order, each with its own output.

## Pass 1 — Structure

Work on the manuscript as a whole. For each scene, write one line: `want / obstacle / change`. Then:

- Delete or merge scenes whose `change` duplicates another's.
- Move the scene that starts the real pressure closer to the opening. Most drafts begin one scene too early.
- Check that the middle escalates rather than repeats: the second attempt must cost more than the first.
- Check that the ending resolves the premise's question, not a different, easier one.

Do not touch sentences in this pass. Report the scene surgery you performed.

## Pass 2 — Scene and information

- Trim entrances, exits, and travel. Enter late, leave early.
- Check what the reader knows at each scene's start; make sure nothing is explained twice.
- Replace summary with scene wherever a decision changes, and summary where nothing does.
- Verify the ledger: call forms, ages, injuries, and items must match `kb/`. Fix the prose, not the ledger, unless the ledger itself is wrong.
- Confirm every scene has at least one concrete physical detail that is not decoration.

## Pass 3 — Sentence

- Cut roughly a tenth of the characters. Cut before adding; if a paragraph still needs work after cutting, rewrite it, do not pad it.
- Remove adverbial intensifiers and emotion labels. See `../references/imagery.md`.
- Break runs of identical sentence endings, three or more in a row.
- Split sentences over the contract's maximum, or replace them with two short ones.
- Delete the last sentence of any paragraph that only summarizes it.
- Read the dialogue aloud in your head: if two characters could swap lines unchanged, rewrite one.

## Verification

- Run `python3 <skill-dir>/scripts/check_prose.py <work>/manuscript`, save to `checks/NN-revise.txt`, and report before/after numbers.
- Diff character count per file against the previous pass so cutting is visible.
- Report the three highest-leverage changes and the one thing you deliberately left alone.
