import {
  renderDeclarations,
  type CodemodeJsonSchema,
  type CodemodeTool,
} from "@earendil-works/pi-codemode";

import type { WatchTool, WatchToolCatalog } from "../ports/watch-tool";

const TEXT_OUTPUT_SCHEMA: CodemodeJsonSchema = { type: "string" };

export interface WatchToolSectionOptions {
  readonly ownerFeaturesAllowed?: boolean;
}

export function filterWatchToolsForAudience(
  tools: readonly WatchTool[],
  ownerFeaturesAllowed: boolean,
): readonly WatchTool[] {
  return tools.filter((tool) => tool.audience !== "owner" || ownerFeaturesAllowed);
}

/**
 * Why: keeps the watch sandbox TypeScript declarations aligned with the catalog
 * and attaches them only when watch_add or watch_update is loaded.
 */
export function renderWatchToolSection(
  catalog: WatchToolCatalog,
  options: WatchToolSectionOptions = {},
): string | undefined {
  const tools = filterWatchToolsForAudience(catalog.tools, options.ownerFeaturesAllowed === true);
  if (tools.length === 0) return undefined;
  const declarations: CodemodeTool[] = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema ?? TEXT_OUTPUT_SCHEMA,
    execute: (args, { signal }) => tool.execute(args, { signal }),
  }));
  return [
    "Available watch sandbox tools (`await tools.<name>({ ...args })`):",
    ["```ts", renderDeclarations({ tools: declarations }).trim(), "```"].join("\n"),
  ].join("\n\n");
}
