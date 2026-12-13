export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface ModelConfiguration {
  readonly provider: string;
  readonly model: string;
  readonly thinkingLevel?: ThinkingLevel;
}
