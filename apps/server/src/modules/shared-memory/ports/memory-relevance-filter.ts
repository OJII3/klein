export interface MemoryRelevanceCandidate {
  readonly id: string;
  readonly text: string;
}

export interface MemoryRelevanceMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface MemoryRelevanceImage {
  readonly data: string;
  readonly mimeType: string;
}

export interface MemoryRelevanceVerdict {
  readonly id: string;
  readonly keep: boolean;
  readonly probability?: number;
}

export interface MemoryRelevanceFilterResult {
  readonly verdicts: readonly MemoryRelevanceVerdict[];
  readonly error?: string;
}

export interface MemoryRelevanceFilter {
  filter(input: {
    readonly query: string;
    readonly recentConversation?: readonly MemoryRelevanceMessage[];
    readonly images?: readonly MemoryRelevanceImage[];
    readonly candidates: readonly MemoryRelevanceCandidate[];
  }): Promise<MemoryRelevanceFilterResult>;
}
