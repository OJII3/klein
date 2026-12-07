# Diagnosis and Revision

Judge first, rewrite second, and keep the two in separate passes. Diagnosis is read-only unless the request explicitly asks for fixes; revision follows the three passes below, in order.

## Part 1: Diagnosis (read-only)

### Read order

1. Read the whole piece once without notes. Record only the first place attention dropped and the first place it returned.
2. Read again with the structural question: what does the viewpoint character want in each scene, and what does the scene cost them?
3. Then read the opening 500 characters, the middle scene, and the final 500 characters closely, out loud in your head.

### Checks

- **Premise**: can you state who wants what, what blocks it, and what changes, in one sentence? If not, the premise is the top finding.
- **Opening**: does pressure exist in the first paragraph, or is the piece still arriving?
- **Middle**: does each attempt cost more than the last, or does the draft repeat the same scene with new scenery?
- **Ending**: does the last scene answer the question the opening raised, and does the final sentence land on the change rather than on explanation?
- **Viewpoint**: any moment where the narration reports something the viewpoint could not perceive? Any head-hopping? See `viewpoint.md`.
- **Voice**: does the narration sound like one person? Does each speaker have distinct syntax?
- **Detail**: concrete objects doing work, or adjectives standing in for observation? See `imagery.md`.
- **Rhythm**: runs of same-length sentences, runs of identical endings, paragraphs that are all narration or all dialogue.

### Machine evidence

Run `python3 <skill-dir>/scripts/check_prose.py <work>/manuscript`. Quote the numbers that support a finding: error counts, the sentence-length spread, the AI-flavor signals. Numbers without a diagnosis are noise; a diagnosis without a location is unactionable.

### Rank and phrase

- Order findings by how much the piece improves if fixed, not by how easy they are to fix.
- For each finding: location (file and first line), symptom quoted in one short line, cause in one sentence, and the smallest repair that addresses the cause.
- Never stack more than seven findings. A long list is a refusal to choose.
- Do not praise, except for one line stating what the piece already does well and must not lose while fixing.

## Part 2: Revision (three passes, in order)

Each pass has its own output. Do not fix sentences while the structure is still moving.

### Pass 1 — Structure

Work on the manuscript as a whole. For each scene, write one line: `want / obstacle / change`. Then:

- Delete or merge scenes whose `change` duplicates another's.
- Move the scene that starts the real pressure closer to the opening; most drafts begin one scene too early.
- Check that the middle escalates rather than repeats: the second attempt must cost more than the first.
- Check that the ending resolves the premise's question, not a different, easier one.

Do not touch sentences in this pass. Report the scene surgery you performed.

### Pass 2 — Scene and information

- Trim entrances, exits, and travel. Enter late, leave early.
- Check what the reader knows at each scene's start; nothing may be explained twice.
- Replace summary with scene wherever a decision changes, and keep summary where nothing does.
- Verify the ledger: call forms, ages, injuries, and items must match `kb/`. Fix the prose, not the ledger, unless the ledger itself is wrong.
- Confirm every scene has at least one concrete physical detail that is not decoration.

### Pass 3 — Sentence

- Cut roughly a tenth of the characters. Cut before adding; if a paragraph still needs work after cutting, rewrite it, do not pad it.
- Remove adverbial intensifiers and emotion labels (see `imagery.md`).
- Break runs of identical sentence endings, three or more in a row.
- Split sentences over the contract's maximum, or replace them with two short ones.
- Delete the last sentence of any paragraph that only summarizes the paragraph.
- Read the dialogue in your head: if two characters could swap lines unchanged, rewrite one.

## Verification

- Save the before pass to `checks/NN-before.txt` and the after pass to `checks/NN-after.txt`; report both with the delta.
- Diff character count per file so cutting is visible.
- Report the three highest-leverage changes and the one thing you deliberately left alone.
- Do not fix an AI-flavor signal by swapping the flagged word for a synonym. Fix the cause: the repeated move, the explained emotion, the uniform rhythm. The counters measure sameness, not vocabulary.
