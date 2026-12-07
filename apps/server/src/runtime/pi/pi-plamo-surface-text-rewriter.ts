import type { Api, AssistantMessage, Model, Usage } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import type {
  SurfaceTextRewriteRequest,
  SurfaceTextRewriteResult,
  SurfaceTextRewriter,
} from "@agents/core/surface-text-rewriter";
import {
  shouldRewriteSurfaceText,
  type SurfaceTextRewritePrefilter,
} from "@agents/core/surface-text-rewrite-prefilter";
import { MAX_SURFACE_TEXT_REWRITE_TOKENS } from "./pi-surface-text-rewriter";

export type PlamoRewriteSurface = "chat" | "speech" | "label";

export const SURFACE_TEXT_REWRITE_PLAMO_POLICY_VERSION = "plamo-rewrite-v1";
const PLAMO_RESERVED_TOKEN_PREFIX = "<|plamo:";

export function resolvePlamoRewriteSurface(toolName: string, index: number): PlamoRewriteSurface {
  if (toolName === "discord_speak" || toolName === "discord_voice") {
    return "speech";
  }
  if (toolName === "discord_ask" && index > 0) {
    return "label";
  }
  return "chat";
}

export function buildPlamoRewriteSystemPrompt(surface: PlamoRewriteSurface): string {
  return `[plamo-rewrite]\nsurface=${surface}`;
}

export class PiPlamoSurfaceTextRewriter implements SurfaceTextRewriter {
  constructor(
    private readonly modelRuntime: Pick<ModelRuntime, "completeSimple">,
    private readonly model: Model<Api>,
    private readonly options: {
      readonly timeoutMs: number;
      readonly prefilter?: SurfaceTextRewritePrefilter;
    },
  ) {}

  async rewrite(request: SurfaceTextRewriteRequest): Promise<SurfaceTextRewriteResult> {
    /** Protocol: PLaMo rewrite chat_template.jinja reads [plamo-rewrite] from the system role, while pi-ai sends developer when model.reasoning is true. */
    const model: Model<Api> = this.model.reasoning
      ? { ...this.model, reasoning: false }
      : this.model;
    const maxTokens =
      model.maxTokens > 0
        ? Math.min(model.maxTokens, MAX_SURFACE_TEXT_REWRITE_TOKENS)
        : MAX_SURFACE_TEXT_REWRITE_TOKENS;
    const deadline = Date.now() + this.options.timeoutMs;
    const prefilter = this.options.prefilter ?? "wordlist";

    const rewrittenTexts: string[] = [];
    let totalUsage: Usage | undefined;

    for (const [index, text] of request.texts.entries()) {
      /** Security: Pass texts containing reserved PFML3 tokens straight through so untrusted text cannot inject control tags or trigger template rejection. */
      if (text.includes(PLAMO_RESERVED_TOKEN_PREFIX)) {
        rewrittenTexts.push(text);
        continue;
      }

      if (!shouldRewriteSurfaceText(text, prefilter)) {
        rewrittenTexts.push(text);
        continue;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new Error("PLaMo surface text rewrite timed out");
      }

      const surface = resolvePlamoRewriteSurface(request.toolName, index);
      const response = await this.modelRuntime.completeSimple(
        model,
        {
          systemPrompt: buildPlamoRewriteSystemPrompt(surface),
          messages: [
            {
              role: "user",
              content: text,
              timestamp: Date.now(),
            },
          ],
        },
        {
          maxTokens,
          temperature: 0,
          signal: AbortSignal.timeout(remainingMs),
          cacheRetention: "none",
        },
      );

      if (response.stopReason !== "stop") {
        throw new Error(
          `${response.errorMessage ?? "PLaMo surface text rewrite did not complete"} ` +
            `(stop reason: ${response.stopReason})`,
        );
      }

      const rewritten = extractText(response);
      if (!rewritten) {
        throw new Error("PLaMo surface text rewrite returned a blank text");
      }
      if (surface === "label" && rewritten.includes("\n")) {
        throw new Error("PLaMo surface text rewrite returned a multiline label");
      }

      rewrittenTexts.push(rewritten);
      if (response.usage) {
        totalUsage = totalUsage ? mergeUsage(totalUsage, response.usage) : response.usage;
      }
    }

    return {
      texts: rewrittenTexts,
      model: { provider: this.model.provider, modelId: this.model.id },
      policyVersion: SURFACE_TEXT_REWRITE_PLAMO_POLICY_VERSION,
      ...(totalUsage ? { usage: totalUsage } : {}),
    };
  }
}

function extractText(response: AssistantMessage): string {
  return response.content
    .filter((content) => content.type === "text")
    .map((content) => content.text)
    .join("\n")
    .trim();
}

function mergeUsage(left: Usage, right: Usage): Usage {
  const reasoning =
    left.reasoning !== undefined || right.reasoning !== undefined
      ? (left.reasoning ?? 0) + (right.reasoning ?? 0)
      : undefined;
  return {
    input: left.input + right.input,
    output: left.output + right.output,
    ...(reasoning !== undefined ? { reasoning } : {}),
    cacheRead: left.cacheRead + right.cacheRead,
    cacheWrite: left.cacheWrite + right.cacheWrite,
    totalTokens: left.totalTokens + right.totalTokens,
    cost: {
      input: left.cost.input + right.cost.input,
      output: left.cost.output + right.cost.output,
      cacheRead: left.cost.cacheRead + right.cost.cacheRead,
      cacheWrite: left.cost.cacheWrite + right.cost.cacheWrite,
      total: left.cost.total + right.cost.total,
    },
  };
}
