import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";

/**
 * Why: Defines a tool that marks a conversation turn as intentionally silent. The core layer uses the marker to keep
 * silent tools away from roles that do not own a conversation surface.
 */
export function defineSilentTool<TParams extends TSchema, TDetails = unknown>(
  tool: ToolDefinition<TParams, TDetails>,
) {
  return {
    ...defineTool(tool),
    silent: true as const,
  };
}
