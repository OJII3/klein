import {
  sharedMemoryScopeKey,
  type SharedMemoryScope,
  type SharedMemoryScopeState,
} from "./shared-memory";

const NON_WORD_NGRAM = /^[\s\p{P}]+$/u;

export interface ScoredSharedMemoryFact {
  readonly scope: SharedMemoryScope;
  readonly factIndex: number;
  readonly text: string;
  readonly score: number;
}

export function hasNgramTerms(query: string): boolean {
  return createBigrams(query).size > 0;
}

export function ngramScore(query: string, text: string): number {
  const queryBigrams = createBigrams(query);
  if (queryBigrams.size === 0) return 0;

  const textBigrams = createBigrams(text);
  let overlap = 0;
  for (const bigram of queryBigrams) {
    if (textBigrams.has(bigram)) overlap += 1;
  }
  return overlap / queryBigrams.size;
}

export function rankSharedMemoryFacts(
  query: string,
  states: readonly SharedMemoryScopeState[],
): readonly ScoredSharedMemoryFact[] {
  const scored: (ScoredSharedMemoryFact & { readonly stateIndex: number })[] = states.flatMap(
    (state, stateIndex) =>
      state.memory.facts.map((text, factIndex) => ({
        factIndex,
        score: ngramScore(query, text),
        scope: state.scope,
        stateIndex,
        text,
      })),
  );

  return scored
    .toSorted(
      (left, right) =>
        right.score - left.score ||
        scopeSpecificity(right.scope) - scopeSpecificity(left.scope) ||
        left.stateIndex - right.stateIndex ||
        left.factIndex - right.factIndex,
    )
    .map(({ factIndex, score, scope, text }) => ({ factIndex, score, scope, text }));
}

export function sharedMemoryFactKey(scope: SharedMemoryScope, factIndex: number): string {
  return `${sharedMemoryScopeKey(scope)}:${factIndex}`;
}

export function selectSharedMemoryFacts(
  states: readonly SharedMemoryScopeState[],
  selected: ReadonlySet<string>,
): SharedMemoryScopeState[] {
  return states.map((state) => ({
    memory: {
      facts: state.memory.facts.filter((_, factIndex) =>
        selected.has(sharedMemoryFactKey(state.scope, factIndex)),
      ),
      preferences: state.memory.preferences,
    },
    scope: state.scope,
  }));
}

function createBigrams(value: string): ReadonlySet<string> {
  const characters = Array.from(value.normalize("NFKC").toLowerCase());
  const bigrams = new Set<string>();
  for (let index = 0; index < characters.length - 1; index += 1) {
    const left = characters[index];
    const right = characters[index + 1];
    if (left === undefined || right === undefined) continue;
    const bigram = `${left}${right}`;
    if (!NON_WORD_NGRAM.test(bigram)) bigrams.add(bigram);
  }
  return bigrams;
}

function scopeSpecificity(scope: SharedMemoryScope): number {
  switch (scope.type) {
    case "thread":
      return 3;
    case "channel":
      return 2;
    case "guild":
      return 1;
    default: {
      const exhaustive: never = scope;
      throw new Error(`Unsupported shared memory scope: ${String(exhaustive)}`);
    }
  }
}
