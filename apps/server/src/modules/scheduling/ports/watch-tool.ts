import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";

export interface WatchToolExecutionContext {
  readonly signal: AbortSignal;
}

export type WatchToolAudience = "all" | "owner";

/**
 * Why: watch scripts run in an isolated QuickJS sandbox and only expose this
 * catalog instead of regular session tools.
 */
export interface WatchTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: CodemodeJsonSchema;
  readonly outputSchema?: CodemodeJsonSchema;
  readonly audience?: WatchToolAudience;
  execute(args: unknown, context: WatchToolExecutionContext): Promise<unknown>;
}

export interface WatchToolCatalog {
  readonly tools: readonly WatchTool[];
}

export function filterWatchToolsForAudience(
  tools: readonly WatchTool[],
  ownerFeaturesAllowed: boolean,
): readonly WatchTool[] {
  return tools.filter((tool) => tool.audience !== "owner" || ownerFeaturesAllowed);
}
