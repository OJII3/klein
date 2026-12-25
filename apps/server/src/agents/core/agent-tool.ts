import type { TSchema } from "typebox";

import type { SurfaceTextAdapter } from "./surface-text-adapter";

export interface AgentTool {
  readonly name: string;
  readonly surface?: boolean;
  readonly primarySurface?: boolean;
  readonly silent?: boolean;
  readonly parameters?: TSchema;
  readonly rewriteText?: SurfaceTextAdapter;
}
