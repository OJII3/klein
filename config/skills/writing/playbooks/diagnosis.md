# Playbook: Diagnosis

Goal: judge prose and return ranked findings without rewriting it. This pass is read-only unless the kickoff explicitly asks for fixes.

## Read order

1. Read the whole piece once without notes. Record only the first place attention dropped and the first place it returned.
2. Read again with the structural question: what does the viewpoint character want in each scene, and what does the scene cost them?
3. Then read the opening 500 characters, the middle scene, and the final 500 characters closely, out loud in your head.

## Checks

- **Premise**: can you state who wants what, what blocks it, and what changes, in one sentence? If not, the premise is the top finding.
- **Opening**: does pressure exist within the first paragraph, or is the piece still arriving?
- **Middle**: does each attempt cost more than the last, or does the draft repeat the same scene with new scenery?
- **Ending**: does the last scene answer the question the opening raised, and does the final sentence land on the change rather than on explanation?
- **Viewpoint**: any moment where the narration reports something the viewpoint could not perceive? Any head-hopping?
- **Voice**: does the narration sound like one person? Does each speaker have distinct syntax?
- **Detail**: concrete objects doing work, or adjectives standing in for observation?
- **Rhythm**: runs of same-length sentences, runs of identical endings, paragraphs that are all narration or all dialogue.

## Rank and phrase

- Order findings by how much the piece improves if fixed, not by how easy they are to fix.
- For each finding: location (file and first line), symptom quoted in one short line, cause in one sentence, and the smallest repair that addresses the cause.
- Never stack more than seven findings. A long list is a refusal to choose.
- Do not praise in the report except as one line stating what the piece already does well and must not lose while fixing.

## Machine evidence

Run `python3 <skill-dir>/scripts/check_prose.py <work>/manuscript` and quote the numbers that support a finding. Numbers without a diagnosis are noise; a diagnosis without a location is unactionable.
