export type TextDiffPartKind = "equal" | "removed" | "added";

export interface TextDiffPart {
  readonly kind: TextDiffPartKind;
  readonly text: string;
  readonly offset: number;
}

export interface TextDiff {
  readonly original: readonly TextDiffPart[];
  readonly rewritten: readonly TextDiffPart[];
}

// Why: Keep the quadratic table bounded for unexpectedly large tool texts.
const MAX_DIFF_CELLS = 4_000_000;
const WORD_SEGMENTER = new Intl.Segmenter("ja", { granularity: "word" });

export function diffText(original: string, rewritten: string): TextDiff {
  if (original === rewritten) {
    return {
      original: original.length > 0 ? [{ kind: "equal", text: original, offset: 0 }] : [],
      rewritten: rewritten.length > 0 ? [{ kind: "equal", text: rewritten, offset: 0 }] : [],
    };
  }

  const left = tokenize(original);
  const right = tokenize(rewritten);
  if (left.length * right.length > MAX_DIFF_CELLS) {
    return {
      original: original.length > 0 ? [{ kind: "removed", text: original, offset: 0 }] : [],
      rewritten: rewritten.length > 0 ? [{ kind: "added", text: rewritten, offset: 0 }] : [],
    };
  }

  const cols = right.length + 1;
  const lengths = new Uint32Array((left.length + 1) * cols);
  for (let leftIndex = left.length - 1; leftIndex >= 0; leftIndex -= 1) {
    const row = leftIndex * cols;
    const nextRow = row + cols;
    for (let rightIndex = right.length - 1; rightIndex >= 0; rightIndex -= 1) {
      lengths[row + rightIndex] =
        left[leftIndex] === right[rightIndex]
          ? lengths[nextRow + rightIndex + 1] + 1
          : Math.max(lengths[nextRow + rightIndex], lengths[row + rightIndex + 1]);
    }
  }

  const originalParts: TextDiffPart[] = [];
  const rewrittenParts: TextDiffPart[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      appendPart(originalParts, "equal", left[leftIndex]);
      appendPart(rewrittenParts, "equal", right[rightIndex]);
      leftIndex += 1;
      rightIndex += 1;
    } else if (
      lengths[(leftIndex + 1) * cols + rightIndex] >= lengths[leftIndex * cols + rightIndex + 1]
    ) {
      appendPart(originalParts, "removed", left[leftIndex]);
      leftIndex += 1;
    } else {
      appendPart(rewrittenParts, "added", right[rightIndex]);
      rightIndex += 1;
    }
  }
  while (leftIndex < left.length) {
    appendPart(originalParts, "removed", left[leftIndex]);
    leftIndex += 1;
  }
  while (rightIndex < right.length) {
    appendPart(rewrittenParts, "added", right[rightIndex]);
    rightIndex += 1;
  }

  return { original: originalParts, rewritten: rewrittenParts };
}

function tokenize(text: string): string[] {
  return Array.from(WORD_SEGMENTER.segment(text), (part) => part.segment);
}

function appendPart(parts: TextDiffPart[], kind: TextDiffPartKind, text: string): void {
  if (text.length === 0) return;
  const last = parts[parts.length - 1];
  if (last?.kind === kind) {
    parts[parts.length - 1] = { ...last, text: last.text + text };
    return;
  }
  const offset = last === undefined ? 0 : last.offset + last.text.length;
  parts.push({ kind, text, offset });
}
