export interface MemoryRelevanceCandidate {
  readonly id: string;
  readonly text: string;
}

export interface MemoryRelevanceVerdict {
  readonly id: string;
  readonly keep: boolean;
  readonly probability?: number;
}

export interface MemoryRelevanceFilter {
  filter(input: {
    readonly query: string;
    readonly candidates: readonly MemoryRelevanceCandidate[];
  }): Promise<readonly MemoryRelevanceVerdict[]>;
}
