# Fiction: Design, Then Draft

Two passes, never one. The design pass writes `design.md` and `style.md` and no prose; the drafting pass turns a frozen design into manuscript files. Revision is a third pass and lives in `diagnosis.md`.

## 1. Write `design.md` to the gate template

`check_design.py` reads `design.md` by label, so use these headings and labels exactly. Put invented content after the colon; an empty value fails the gate.

```markdown
# <working title>

## Aim

Reader: <who this is for, one clause>
Length: <total characters, e.g. 12000>
Register: <narration register, dialogue register>
Arrival: <the one thing the piece must leave behind>

## Frame

Person: <first / third limited / third omniscient>
Tense: <past / present>
Distance: <close / middle / far, and where it moves>
Knowledge: <what the narrator may not report>

## Scenes

### Scene 1

Where: <place and time, one clause>
Want: <what the viewpoint character is trying to do now>
Obstacle: <what pushes back, and from where>
Change: <what is different when the scene ends>

### Scene 2

...

## Questions

- <deliberately open items, marked [?]>
```

`[?]`, `TODO`, `TBD`, and `未定` fail the gate inside `## Aim` and `## Frame`; open items belong under `## Questions`. The gate requires `Knowledge` in the frame, and `Distance` for fiction or `Stance` for an essay.

### Fill the premise before the frame

Write these five lines under `## Aim` as prose, and do not continue until each is specific:

1. Who wants what, in one sentence, with a concrete verb.
2. What blocks it, and why the obvious workaround fails.
3. What must be given up to get it, or what is lost by failing.
4. What changes for the character between the first and last scene.
5. Why this story cannot be told about a different person.

A premise that only describes a situation ("a girl lives on a floating island") is not a premise. Attach a want and a cost.

Length sets the scene count: roughly one scene per 3,000–5,000 characters. Fewer scenes than that compress the design; more make each piece too short to change anything.

## 2. Freeze the frame

Record `Person`, `Tense`, `Distance`, and `Knowledge` once and do not revisit them while drafting. See `viewpoint.md` for what each choice costs. The frame is the one part of the design that a draft may not renegotiate silently.

## 3. Build scene cards

One card per scene, exactly the four labels above. The gate fails a card with no `Change` and flags one whose `Change` only restates `Obstacle`; fix both before drafting. Reject a scene whose `Want` repeats the previous scene's `Want` with no escalation.

Cut dead weight: if removing a card leaves every later card still working, remove it.

## 4. Start the ledger

Create `kb/people.md`, `kb/facts.md`, and `kb/questions.md` with the names, call forms, and open questions the design already fixes. Anything the design leaves deliberately unresolved goes under `## Questions` as `[?]`, never invented later in prose.

## 5. Write the style contract

`style.md` holds, in about one page:

- average and maximum sentence length, and where short sentences cluster
- ending habits to use and to avoid
- narration register, dialogue register, and how each speaker differs in syntax
- metaphor budget per scene
- a `## Banned` list with at least three entries: emotion labels, adverbial intensifiers, summary sentences that explain the scene, clichéd openings and closings
- three sample sentences in the target voice, written by you, that later drafts are matched against

Derive the contract from the person's own writing whenever they supplied it; otherwise derive it from `references/style.md` and `references/genre.md` and say so in the report. The gate fails a `style.md` under 120 characters or one without a `## Banned` list of three entries.

## 6. Acceptance for the design pass

- the gate exits 0
- every scene card carries all four labels
- `style.md` names both preferred and banned moves
- no prose beyond the three sample sentences in `style.md`

## 7. Drafting

One chapter file per pass, in scene-card order. Never skip ahead to a scene whose cards are incomplete; raise the gap instead.

- Forward only. Do not reread for polish while drafting; polish is a separate pass.
- When a fact is missing, insert `[?]` and keep the sentence running. Collect every `[?]` for the report.
- Match `style.md`, not your instinct. If the contract is wrong, say so after the pass; do not violate it in silence.
- Write `manuscript/NN-title.md`, numbers zero-padded so order is obvious. Update `kb/` in the same pass for anything durable introduced.

### Per-scene construction

1. Enter late: start after the greeting, after the walk, at the moment pressure exists.
2. Anchor the scene in two non-visual senses and one concrete object within the first paragraph. No weather as a mood substitute.
3. Keep the viewpoint's perception only: report what they notice, not what the narration knows.
4. Give each speaking character a distinct syntax, not just a distinct vocabulary.
5. Show emotion through what the body does, what the eye lands on, and what the character does next.
6. End on the change the card promised, on the last possible sentence.

### Sentence discipline

- Vary length deliberately: a run of medium sentences earns one long sentence, and a decision earns a short one.
- Never let the same sentence ending run three times; check with the script rather than by ear.
- Cut adverbial intensifiers on the first pass: 「とても」「非常に」「すごく」「かなり」.
- Prefer a specific noun to an adjective plus a generic noun (「大きな木」→「楠」).
- One metaphor per scene, carried far enough to do work.
- Do not write a sentence that explains the previous sentence.

### Draft acceptance

- `check_prose.py` run on `manuscript/`, output saved under `checks/`, numbers quoted in the report
- `[?]` gaps listed, not buried
- `kb/` updated for every durable fact the draft introduced
