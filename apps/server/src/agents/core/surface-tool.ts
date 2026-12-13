import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";

import type { SurfaceTextAdapter } from "./surface-text-adapter";

/**
 * Why: Defines a tool that writes to the conversation surface. The core layer uses
 * the marker to keep surface tools away from roles that may not speak. A
 * primary surface tool is the default way the agent reaches the conversation;
 * other surface tools serve narrower purposes.
 */
export function defineSurfaceTool<TParams extends TSchema, TDetails = unknown>(
  tool: ToolDefinition<TParams, TDetails>,
  options?: {
    readonly primary?: boolean;
    readonly outcome?: string;
    readonly rewriteText?: SurfaceTextAdapter;
  },
) {
  return {
    ...defineTool(tool),
    surface: true as const,
    ...(options?.primary ? { primarySurface: true as const } : {}),
    ...(options?.outcome ? { surfaceOutcome: options.outcome } : {}),
    ...(options?.rewriteText ? { rewriteText: options.rewriteText } : {}),
  };
}
