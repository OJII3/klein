# Personal Essay and 随筆

An essay is a record of one person noticing something. Its unit is not an argument but a movement of attention, and its contract is that the noticing is honest and specific.

## 1. Write `design.md` to the gate template

`check_design.py` reads `design.md` by label, so use these headings and labels exactly; the essay meaning of each label is in brackets:

```markdown
# <working title>

## Aim

Reader: <who this is for, one clause>
Length: <total characters, e.g. 2400>
Register: <常体 / 敬体, and the narrator's attitude>
Arrival: <the one sentence the piece must arrive at>

## Frame

Person: <usually first person>
Tense: <past, with the return to now>
Stance: <amused / embarrassed / stubborn / quietly wrong — pick one>
Knowledge: <what the narrator could not have noticed at the time>

## Scenes

### Scene 1

Where: <the concrete moment, one clause>
Want: <what the narrator is trying to understand or do here>
Obstacle: <the detail that does not fit the first meaning>
Change: <what the narrator sees differently now>

## Questions

- <deliberately open items, marked [?]>
```

Open items belong under `## Questions`; `[?]`, `TODO`, `TBD`, and `未定` fail the gate inside `## Aim` and `## Frame`. The gate requires `Knowledge` in the frame and `Stance` in place of fiction's `Distance`.

## 2. Write the style contract

`style.md` holds the narration register, the narrator's attitude, sentence length and endings, metaphor budget, and a `## Banned` list of at least three moves. Derive it from the person's own essays when they supplied them; otherwise take it from `references/style.md` and `references/essay.md` and say so in the report. The gate fails a contract under 120 characters or without the banned list.

## 3. Find the core before structure

- Answer three questions in the design: what happened, what I thought it meant then, what I think it means now.
- The gap between the second and third answer is the essay. If there is no gap, there is no essay yet, only a report.
- Name the one sentence the piece must arrive at. If it can be said in the first line, the piece has nowhere to go.
- Keep the why and the why-not of the subject. The why-not prevents the obvious, already-written version of the topic.

## 4. Structure

- Move from scene to reflection, not reflection to illustration. Open on a concrete moment and let the meaning arrive later.
- Standard shape: scene → complication (a detail that does not fit the first meaning) → widening (a second scene, or a fact from outside) → return to the scene with changed sight → a last line that lands without summarizing.
- Keep two or three scenes at most in a short essay. More scenes turn it into a diary.
- Alternate the frame: a sentence of thought, a sentence of description, a line of dialogue. Sixty characters of pure abstraction in a row is where readers leave.

## 5. Openings

- Begin inside a moment with a body or an object in it. Avoid the meta-opening that announces the topic, and avoid the dictionary or "in recent years" opening.
- A first sentence may be strange, but it must be true and specific. Strange and general reads as performance.

## 6. Voice and distance

- First person, one narrator, one attitude toward the self: amused, embarrassed, stubborn, quietly wrong. Choose one and hold it (the `Stance` line).
- Allow the narrator to be wrong, small, and petty. An essay whose narrator is always reasonable has no tension.
- Do not address the reader as "you" unless the piece is an instruction; in Japanese 随筆, 「あなた」 usually breaks the intimacy it wants.

## 7. Endings

- End on the concrete, not on the lesson. Return to the object or gesture from the opening and let it stand changed.
- Cut the sentence that states the moral, then cut the sentence that hedges the moral.
- If the last line could be printed on a calendar, it is wrong.

## 8. Drafting

- One scene file per pass under `manuscript/`, in design order, forward only. `[?]` for a missing fact, listed in the report.
- Each reflection paragraph must be earned by a scene paragraph within the previous page; if not, the reflection is claiming experience it has not shown.
- Match `style.md`. The essay narrator's register is the contract; a sudden 敬体 or a sudden aphorism is a contract break, not a flourish.
- See `references/viewpoint.md` for how first-person distance moves, and `references/imagery.md` for showing a feeling through an object instead of naming it.

## Banned moves

- General statements about "people today" or "the modern age".
- Announcing significance (「この出来事は私にとって大きな意味があった」).
- Listing feelings instead of one scene that produced them.
- Balanced both-sides conclusions where the essay had a real stake.
- Advice addressed to the reader at the end.

## Checklist

- One scene to open on, one sentence the piece is aiming at.
- A gap between then-meaning and now-meaning.
- Concrete detail in every third paragraph.
- The last line is an image or an action, not a thesis.
- Nothing the narrator could not have noticed at the time, unless the piece marks the return.
