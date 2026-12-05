import type { Usage } from "@earendil-works/pi-ai";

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
