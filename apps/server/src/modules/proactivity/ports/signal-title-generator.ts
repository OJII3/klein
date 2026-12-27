import type { ProactiveSignal } from "@shared/contracts/proactive-signal";

export interface SignalTitleInput {
  readonly source: ProactiveSignal["source"];
  readonly topic: string;
  readonly summary: string;
  readonly evidence?: ProactiveSignal["evidence"];
}

export interface SignalTitleGenerator {
  generateTitle(input: SignalTitleInput): Promise<string>;
}
