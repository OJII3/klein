import type { Usage } from "@earendil-works/pi-ai";

export const SURFACE_TEXT_REWRITE_CUSTOM_TYPE = "klein-surface-text-rewrite";

export interface SurfaceTextRewriteRequest {
  readonly toolName: string;
  readonly texts: readonly string[];
}

export interface SurfaceTextRewriteResult {
  readonly texts: readonly string[];
  readonly model: { readonly provider: string; readonly modelId: string };
  readonly policyVersion: string;
  readonly usage?: Usage;
}

export interface SurfaceTextRewriter {
  rewrite(request: SurfaceTextRewriteRequest): Promise<SurfaceTextRewriteResult>;
}
