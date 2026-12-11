import type { SlackDigest } from "../domain/slack-digest";

export interface SlackDigestSpoolEntry {
  readonly path: string;
  readonly digest: SlackDigest;
}

export interface SlackDigestSpool {
  listPending(): Promise<readonly SlackDigestSpoolEntry[]>;
  markProcessed(entry: SlackDigestSpoolEntry): Promise<void>;
}
