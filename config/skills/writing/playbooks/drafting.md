# Playbook: Drafting

Goal: turn a frozen design into manuscript files without losing the contract.

## Rules for the room

- One chapter file per pass, in scene-card order. Never skip ahead to a scene whose cards are incomplete; raise the gap instead.
- Forward only. Do not reread for polish while drafting; polish is a separate pass.
- When a needed fact is missing, insert `[?]` and keep the sentence running. Collect every `[?]` for the report.
- Match `style.md`, not your instinct. If the contract is wrong, say so after the pass; do not violate it in silence.

## Per-scene construction

1. Enter late: start after the greeting, after the walk, at the moment pressure exists.
2. Anchor the scene in two senses and one concrete object within the first paragraph. No weather as a mood substitute.
3. Keep the viewpoint's perception only: report what they notice, not what the narration knows.
4. Give each speaking character a distinct syntax, not just a distinct vocabulary.
5. Show emotion through what the body does, what the eye lands on, and what the character does next.
6. End on the change the card promised, on the last possible sentence.

## Sentence discipline while drafting

- Vary length deliberately: a run of medium sentences earns one long sentence, and a decision earns a short one.
- Never repeat the same sentence ending three times in a row; check with the script rather than by ear.
- Cut adverbial intensifiers on first pass: 「とても」「非常に」「すごく」「かなり」.
- Prefer a specific noun to an adjective plus a generic noun.
- One metaphor per scene, carried far enough to do work.
- Do not write a sentence that explains the previous sentence.

## Output and check

- Write `manuscript/NN-title.md`, numbers zero-padded so order is obvious.
- Update `kb/` in the same pass for anything durable introduced: names, ages, injuries, items, promises, deadlines.
- Run `python3 <skill-dir>/scripts/check_prose.py <work>/manuscript`, save to `checks/NN-draft.txt`, and fix only violations the contract agrees with.
- Report: files written, character count per chapter, check numbers, `[?]` list, and the scene you consider weakest.
