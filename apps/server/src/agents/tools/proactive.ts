import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { ProactiveCoordinator } from "@modules/proactivity/application/proactive-coordinator";
import { formatFollowUp } from "@modules/proactivity/domain/follow-up";
import type { ProactiveSignal } from "@modules/proactivity/domain/proactive-signal";
import type { AccessScope } from "@shared/access";

export type ProactiveToolCoordinator = Pick<
  ProactiveCoordinator,
  "createFollowUp" | "listFollowUps" | "closeFollowUp" | "listQueuedSignals" | "dismissSignal"
>;

export function createProactiveTools(
  coordinator: ProactiveToolCoordinator,
  channelId: string,
  accessScope: AccessScope,
) {
  return [
    defineTool({
      name: "follow_up_create",
      label: "Create Follow-up",
      description:
        "Promise to report back about something later. The watcher must already exist in this conversation: a watch, a reminder, or a worker.",
      parameters: Type.Object({
        subject: Type.String({ minLength: 1, maxLength: 200 }),
        watcher_kind: Type.Union([
          Type.Literal("watch"),
          Type.Literal("reminder"),
          Type.Literal("worker"),
        ]),
        watcher_id: Type.String({ minLength: 1, maxLength: 200 }),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const followUp = await coordinator.createFollowUp({
          channelId,
          accessScope,
          subject: params.subject,
          watcher: { kind: params.watcher_kind, id: params.watcher_id },
        });
        return {
          content: [
            {
              type: "text",
              text: `Follow-up created. ID: ${followUp.id} / ${followUp.cadenceLabel}`,
            },
          ],
          details: { id: followUp.id, cadenceLabel: followUp.cadenceLabel },
        };
      },
    }),
    defineTool({
      name: "follow_up_list",
      label: "List Follow-ups",
      description: "List the promises being tracked in this conversation.",
      parameters: Type.Object({}),
      exposure: "deferred",
      async execute() {
        const followUps = await coordinator.listFollowUps(channelId, accessScope);
        if (followUps.length === 0) {
          return {
            content: [{ type: "text", text: "No follow-ups in this conversation." }],
            details: { followUps: [] },
          };
        }

        return {
          content: [
            {
              type: "text",
              text: followUps.map((followUp) => formatFollowUp(followUp)).join("\n"),
            },
          ],
          details: {
            followUps: followUps.map((followUp) => ({
              id: followUp.id,
              subject: followUp.subject,
              status: followUp.status,
              cadenceLabel: followUp.cadenceLabel,
            })),
          },
        };
      },
    }),
    defineTool({
      name: "follow_up_close",
      label: "Close Follow-up",
      description:
        "Close a tracked promise as done or dismissed. Use follow_up_list to find its ID.",
      parameters: Type.Object({
        id: Type.String({ minLength: 1 }),
        status: Type.Union([Type.Literal("done"), Type.Literal("dismissed")]),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const closed = await coordinator.closeFollowUp(
          channelId,
          accessScope,
          params.id,
          params.status,
        );
        return {
          content: [
            {
              type: "text",
              text: closed
                ? `Marked follow-up ${params.id} as ${params.status}.`
                : `Follow-up not found in this conversation: ${params.id}`,
            },
          ],
          details: { id: params.id, closed },
        };
      },
    }),
    defineTool({
      name: "proactive_signal_list",
      label: "List Proactive Signals",
      description:
        "List the queued signals that may be worth mentioning in this conversation, one line per signal.",
      parameters: Type.Object({}),
      exposure: "deferred",
      async execute() {
        const signals = await coordinator.listQueuedSignals(channelId, accessScope);
        if (signals.length === 0) {
          return {
            content: [{ type: "text", text: "No queued signals in this conversation." }],
            details: { signals: [] },
          };
        }

        return {
          content: [
            {
              type: "text",
              text: signals.map((signal) => formatSignalLine(signal)).join("\n"),
            },
          ],
          details: {
            signals: signals.map((signal) => ({
              id: signal.id,
              title: signal.title,
              topic: signal.topic,
              summary: signal.summary,
              urgency: signal.urgency,
            })),
          },
        };
      },
    }),
    defineTool({
      name: "proactive_signal_dismiss",
      label: "Dismiss Proactive Signal",
      description:
        "Dismiss a queued signal in this conversation. Dismissing stores it as dismissed so the same dedupeKey is not notified again. Use proactive_signal_list to find its ID.",
      parameters: Type.Object({ id: Type.String({ minLength: 1 }) }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const dismissed = await coordinator.dismissSignal(channelId, accessScope, params.id);
        return {
          content: [
            {
              type: "text",
              text: dismissed
                ? `Dismissed signal ${params.id}.`
                : `Signal not found in this conversation: ${params.id}`,
            },
          ],
          details: { id: params.id, dismissed },
        };
      },
    }),
  ] as const;
}

function formatSignalLine(signal: ProactiveSignal): string {
  return [
    `ID: ${signal.id}`,
    `title: ${normalizeInlineText(signal.title)}`,
    `topic: ${normalizeInlineText(signal.topic)}`,
    `summary: ${normalizeInlineText(signal.summary)}`,
    `urgency: ${signal.urgency}`,
  ].join(" / ");
}

function normalizeInlineText(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}
