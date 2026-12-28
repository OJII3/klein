import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { WorkerControl, WorkerScope } from "@shared/model/worker/worker-control";
import { resolveAccessScopeUserId, type AccessScope } from "@shared/model/access";
export function createWorkerControlTools(
  target: WorkerControl,
  channelId: string,
  accessScope: AccessScope,
  ownerFeaturesAllowed: boolean,
  sessionFilePath?: () => string | undefined,
) {
  const scope: WorkerScope = {
    conversationKey: { kind: "discord", channelId },
    accessScope,
    ownerFeaturesAllowed,
  };
  const workerUserId = resolveAccessScopeUserId(accessScope, ownerFeaturesAllowed);
  const workerCapabilities = [
    ...(workerUserId !== undefined
      ? [
          "real browser use (agent-browser)",
          ownerFeaturesAllowed
            ? "an unsandboxed shell (bash) on the host, including external accounts and services reachable from this machine"
            : "a sandboxed shell (bash)",
          "secret requests by direct message (secret_request, secret_list, secret_run, secret_delete)",
          "browser auth steps by direct message (auth_request)",
        ]
      : []),
    ...(ownerFeaturesAllowed
      ? ["coding session delegation (coding_session_start, coding_session_send)"]
      : []),
  ];
  const capabilitiesNote =
    workerCapabilities.length > 0
      ? ` Workers in this conversation also have ${workerCapabilities.join(" and ")}, which you do not have directly. Delegate requests needing these capabilities — including host-file or account/service requests — even when you are unsure they are possible: your lack of direct access is not evidence that a worker lacks it, and checking feasibility is the worker's job, not yours. Do not decline such a request as impossible before a worker has checked.`
      : "";
  return [
    defineTool({
      name: "worker_start",
      label: "Start Worker",
      description:
        "Start a worker: a separate agent with its own persistent session and tools. The worker inherits this conversation's history up to this point, so a rough, short handoff is enough — do not pre-research, summarize the conversation, or write a detailed brief. Let the worker infer intent, plan, and manage follow-ups. Start a new worker whenever a different topic or project comes up so each worker only handles its own scope; active workers are limited, so reuse existing workers with worker_send and close finished ones with worker_close. Prefer worker_start over doing multi-step web research, reading long pages or multiple sources, codemode/MCP workflows, improvement/backlog management, or ongoing investigations inline in the conversation. The worker cannot send Discord messages and its result arrives as an event. Use worker_send only to continue the same topic. For requests needing multi-step work, make worker_start the first tool call in the turn, before replying." +
        capabilitiesNote,
      parameters: Type.Object({
        prompt: Type.String({
          minLength: 1,
          maxLength: 4_000,
          description:
            "A brief, rough handoff for the worker (goal or next step). Do not repeat background, URLs, or message IDs that are already in this conversation.",
        }),
      }),
      exposure: "direct",
      async execute(_toolCallId, params) {
        const contextSessionFile = sessionFilePath?.();
        const workerId = await target.start({
          ...scope,
          ownerFeaturesAllowed,
          prompt: params.prompt,
          ...(contextSessionFile ? { contextSessionFile } : {}),
        });
        return {
          content: [
            {
              type: "text",
              text: `Started worker ${workerId}. Its result will arrive as an event.`,
            },
          ],
          details: { workerId },
        };
      },
    }),
    defineTool({
      name: "worker_send",
      label: "Send to Worker",
      description:
        "Send a short follow-up instruction to an existing worker on the same topic. It resumes the worker's session, including the history it inherited when it started, and returns another result event; use worker_start instead when switching to a different topic or project.",
      parameters: Type.Object({
        workerId: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1, maxLength: 4_000 }),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const sent = await target.send(scope, params.workerId, params.message);
        return {
          content: [
            {
              type: "text",
              text: sent
                ? `Sent the follow-up to ${params.workerId}. Its next result will arrive as an event.`
                : `No worker ${params.workerId} is available.`,
            },
          ],
          details: { workerId: params.workerId, sent },
        };
      },
    }),
    defineTool({
      name: "worker_close",
      label: "Close Worker",
      description: "Close a worker and discard its session.",
      parameters: Type.Object({ workerId: Type.String({ minLength: 1 }) }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const closed = await target.close(scope, params.workerId);
        return {
          content: [
            {
              type: "text",
              text: closed
                ? `Closed worker ${params.workerId}.`
                : `No worker ${params.workerId} is available.`,
            },
          ],
          details: { workerId: params.workerId, closed },
        };
      },
    }),
    defineTool({
      name: "worker_list",
      label: "List Workers",
      description: "List workers in the current conversation.",
      parameters: Type.Object({}),
      exposure: "deferred",
      async execute() {
        const workers = target.list(scope);
        return {
          content: [
            {
              type: "text",
              text:
                workers.length === 0
                  ? "No workers in this conversation."
                  : workers
                      .map((worker) => `- ${worker.id} [${worker.status}] ${worker.prompt}`)
                      .join("\n"),
            },
          ],
          details: { workers },
        };
      },
    }),
  ] as const;
}
