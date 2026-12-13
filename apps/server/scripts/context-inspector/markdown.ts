import type { EvalFeedbackCase } from "@runtime/pi/session-eval-store";

import {
  analyzeCapturedRequest,
  comparePrefixStability,
  findMatchingContextMeta,
  renderMessageTextForDisplay,
} from "./token-analysis";
import type {
  CapturedLlmRequest,
  InspectSessionResult,
  RecordedTurnStep,
  RecordedTurnTrace,
  ReplaySessionResult,
} from "./context-inspector-types";

export function formatContextInspectionMarkdown(
  result: InspectSessionResult,
  options: {
    readonly title?: string;
    readonly includeTools?: boolean;
    readonly includeProviderPayload?: boolean;
    readonly caseMeta?: EvalFeedbackCase;
  } = {},
): string {
  const lines: string[] = [];
  lines.push(`# ${options.title ?? `Context Inspection (${result.sessionId})`}`);
  lines.push("");
  lines.push(`- Session ID: \`${result.sessionId}\``);
  lines.push(`- Mode: \`${result.mode}\``);

  if (options.caseMeta) {
    lines.push(`- Case ID: \`${options.caseMeta.caseId}\``);
    lines.push(
      `- Reaction: ${options.caseMeta.reaction.emoji} by \`${options.caseMeta.reaction.userId}\` (isOwner=${options.caseMeta.reaction.isOwner}, at=${options.caseMeta.reaction.occurredAt})`,
    );
    lines.push(`- Session Key: \`${options.caseMeta.sourceSession.sessionKey}\``);
    lines.push(`- Owner Features Allowed: ${options.caseMeta.sourceSession.ownerFeaturesAllowed}`);
  }
  lines.push("");

  appendTokenAndCacheSummaryMarkdown(lines, result.requests);

  if (result.trace) {
    appendTraceMarkdown(lines, result.trace);
  }

  for (const request of result.requests) {
    appendRequestMarkdown(lines, request, {
      includeTools: options.includeTools ?? true,
      includeProviderPayload: options.includeProviderPayload ?? false,
    });
  }

  return lines.join("\n");
}

export function formatReplayResultMarkdown(
  result: ReplaySessionResult,
  options: {
    readonly title?: string;
    readonly includeTools?: boolean;
    readonly includeProviderPayload?: boolean;
    readonly caseMeta?: EvalFeedbackCase;
  } = {},
): string {
  const lines: string[] = [];
  lines.push(`# ${options.title ?? `Live Replay (${result.sessionId})`}`);
  lines.push("");
  lines.push(`- Session ID: \`${result.sessionId}\``);
  lines.push(`- Mode: \`${result.mode}\``);
  if (options.caseMeta) {
    lines.push(`- Case ID: \`${options.caseMeta.caseId}\``);
    lines.push(
      `- Reaction: ${options.caseMeta.reaction.emoji} by \`${options.caseMeta.reaction.userId}\` (isOwner=${options.caseMeta.reaction.isOwner})`,
    );
  }
  lines.push("");

  lines.push("## Replay Outcome vs Recorded Response");
  lines.push("");
  if (result.trace?.recordedResponseContent !== undefined || options.caseMeta) {
    const recorded =
      result.trace?.recordedResponseContent ?? options.caseMeta?.recordedResponse.content ?? "";
    lines.push("### Recorded Response (Original)");
    lines.push("````text");
    lines.push(recorded);
    lines.push("````");
    lines.push("");
  }

  lines.push("### Replayed `discord_send` Output");
  if (result.sentMessages.length === 0) {
    lines.push("_No `discord_send` call was made (bot stayed silent)._");
  } else {
    for (const [idx, msg] of result.sentMessages.entries()) {
      lines.push(`#### Sent #${idx + 1}`);
      lines.push("````text");
      lines.push(msg);
      lines.push("````");
    }
  }
  lines.push("");

  if (result.finalAssistantText) {
    lines.push("### Replayed Final Assistant Text");
    lines.push("````text");
    lines.push(result.finalAssistantText);
    lines.push("````");
    lines.push("");
  }

  if (result.replaySteps.length > 0) {
    lines.push("## Replayed Turn Steps");
    lines.push("");
    appendStepsMarkdown(lines, result.replaySteps);
  }

  appendTokenAndCacheSummaryMarkdown(lines, result.requests);

  if (result.trace) {
    appendTraceMarkdown(lines, result.trace);
  }

  for (const request of result.requests) {
    appendRequestMarkdown(lines, request, {
      includeTools: options.includeTools ?? false,
      includeProviderPayload: options.includeProviderPayload ?? false,
    });
  }

  return lines.join("\n");
}

function appendTokenAndCacheSummaryMarkdown(
  lines: string[],
  requests: readonly CapturedLlmRequest[],
): void {
  if (requests.length === 0) return;

  const analyses = requests.map((request) => analyzeCapturedRequest(request));
  lines.push("## Token & Cache Reference");
  lines.push("");
  lines.push(
    "| # | Label | Model | System Tokens | Tools (count / tokens) | Messages (count / tokens) | Total Est. Tokens |",
  );
  lines.push("| --- | --- | --- | ---: | ---: | ---: | ---: |");
  for (const analysis of analyses) {
    lines.push(
      `| ${analysis.requestIndex} | ${escapeTableCell(analysis.label ?? "-")} | ${analysis.model.provider}/${analysis.model.id} | ${analysis.systemPromptTokens} | ${analysis.tools.length} / ${analysis.toolsTotalTokens} | ${analysis.messages.length} / ${analysis.messagesTotalTokens} | ${analysis.totalEstimatedTokens} |`,
    );
  }
  lines.push("");

  if (requests.length >= 2) {
    lines.push("### Prefix Cache Stability");
    lines.push("");
    lines.push(
      "| Transition | Transcript Prefix Match | Provider Payload Prefix Match | First Diff |",
    );
    lines.push("| --- | ---: | ---: | --- |");
    for (let i = 1; i < requests.length; i += 1) {
      const previous = requests[i - 1];
      const current = requests[i];
      if (!previous || !current) continue;
      const stability = comparePrefixStability(previous, current);
      const tRatio = `${(stability.transcript.ratio * 100).toFixed(1)}% (${stability.transcript.sharedPrefixChars}/${stability.transcript.previousTotalChars})`;
      const pRatio = stability.providerPayload
        ? `${(stability.providerPayload.ratio * 100).toFixed(1)}% (${stability.providerPayload.sharedPrefixChars}/${stability.providerPayload.previousTotalChars})`
        : "-";
      const diff =
        stability.providerPayload?.firstDiffPath ??
        (stability.transcript.firstDiffIndex !== undefined
          ? `messages[${stability.transcript.firstDiffIndex}] (${stability.transcript.firstDiffLabel ?? ""})`
          : "none");
      lines.push(`| #${i - 1} -> #${i} | ${tRatio} | ${pRatio} | ${escapeTableCell(diff)} |`);
    }
    lines.push("");
  }

  const first = analyses[0];
  if (first && first.systemSections.length > 0) {
    lines.push("### System Prompt Sections (#0)");
    lines.push("");
    for (const section of first.systemSections) {
      lines.push(`- \`${section.name}\`: ${section.chars} chars (~${section.tokens} tokens)`);
    }
    lines.push("");
  }
}

function appendTraceMarkdown(lines: string[], trace: RecordedTurnTrace): void {
  lines.push("## Recorded Turn Trace (What Happened Originally)");
  lines.push("");
  if (trace.turnContextText) {
    lines.push("### Turn Context (`klein-turn-context`)");
    lines.push("````text");
    lines.push(trace.turnContextText);
    lines.push("````");
    lines.push("");
  }

  if (trace.steps.length > 0) {
    lines.push("### Steps");
    lines.push("");
    appendStepsMarkdown(lines, trace.steps);
  }

  if (trace.assistantTextBeforeCall) {
    lines.push("### Recorded Assistant Reasoning Text Before `discord_send`");
    lines.push("````text");
    lines.push(trace.assistantTextBeforeCall);
    lines.push("````");
    lines.push("");
  }

  if (trace.recordedResponseContent !== undefined) {
    lines.push("### Recorded `discord_send` Content");
    lines.push("````text");
    lines.push(trace.recordedResponseContent);
    lines.push("````");
    lines.push("");
  }
}

function appendStepsMarkdown(lines: string[], steps: readonly RecordedTurnStep[]): void {
  for (const [idx, step] of steps.entries()) {
    const labelParts = [`role=\`${step.role}\``];
    if (step.customType) labelParts.push(`customType=\`${step.customType}\``);
    if (step.toolName) labelParts.push(`tool=\`${step.toolName}\``);
    if (step.isError) labelParts.push(`isError=true`);
    lines.push(`#### Step ${idx + 1}: ${labelParts.join(" ")}`);
    if (step.thinking) {
      lines.push("Thinking:");
      lines.push("````text");
      lines.push(step.thinking);
      lines.push("````");
    }
    if (step.text) {
      lines.push("Text:");
      lines.push("````text");
      lines.push(step.text);
      lines.push("````");
    }
    if (step.toolCalls && step.toolCalls.length > 0) {
      lines.push("Tool Calls:");
      for (const call of step.toolCalls) {
        lines.push(`- \`${call.name}\` (${call.id}):`);
        lines.push("````json");
        lines.push(JSON.stringify(call.arguments, null, 2));
        lines.push("````");
      }
    }
    lines.push("");
  }
}

function appendRequestMarkdown(
  lines: string[],
  request: CapturedLlmRequest,
  options: {
    readonly includeTools: boolean;
    readonly includeProviderPayload: boolean;
  },
): void {
  lines.push(
    `## Raw Request #${request.index}${request.label ? ` (${request.label})` : ""} — \`${request.model.provider}/${request.model.id}\``,
  );
  lines.push("");

  lines.push("### System Prompt (Raw)");
  lines.push("````markdown");
  lines.push(request.systemPrompt);
  lines.push("````");
  lines.push("");

  if (options.includeTools) {
    lines.push(`### Declared Tools (${request.tools.length})`);
    lines.push("````json");
    lines.push(
      JSON.stringify(
        request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
        null,
        2,
      ),
    );
    lines.push("````");
    lines.push("");
  }

  lines.push("### Transcript Messages Sent to Model (Raw)");
  lines.push("");
  for (const [index, message] of request.transcriptMessages.entries()) {
    if (message.role === "system") continue;
    const contextMeta = findMatchingContextMeta(request.contextWithSystem, message, index);
    const metaParts = [`role=\`${message.role}\``];
    if (contextMeta?.customType) metaParts.push(`customType=\`${contextMeta.customType}\``);
    if (message.role === "toolResult") {
      metaParts.push(`tool=\`${message.toolName}\``);
      if (message.isError) metaParts.push(`isError=true`);
    }
    lines.push(`#### [${index}] ${metaParts.join(" ")}`);
    lines.push("````text");
    lines.push(renderMessageTextForDisplay(message));
    lines.push("````");
    lines.push("");
  }

  if (options.includeProviderPayload && request.providerPayload !== undefined) {
    lines.push("### Provider HTTP Payload (Raw JSON)");
    lines.push("````json");
    lines.push(JSON.stringify(request.providerPayload, null, 2));
    lines.push("````");
    lines.push("");
  }
}

function escapeTableCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}
