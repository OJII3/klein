import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { AuthRequestIntake } from "@modules/auth-requests/ports/auth-request-service";
import {
  AUTH_REQUEST_CODE_MAX_LENGTH,
  AUTH_REQUEST_MAX_TTL_MINUTES,
  AUTH_REQUEST_SERVICE_PATTERN,
  AUTH_REQUEST_URL_MAX_LENGTH,
  AUTH_REQUEST_VERIFY_MAX_LENGTH,
} from "@modules/auth-requests/domain/auth-request";
import type { AccessScope } from "@shared/kernel/access";

export interface AuthRequestToolDependencies {
  readonly requests: AuthRequestIntake;
  readonly userId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly workerId: string;
}

interface AuthRequestToolDetails {
  readonly status: "requested" | "pending" | "unavailable";
  readonly requestId?: string;
}

export function createAuthRequestTools(
  dependencies: AuthRequestToolDependencies,
): readonly ToolDefinition[] {
  return [
    defineTool({
      name: "auth_request",
      label: "Request Auth Step",
      description:
        "Ask the linked Discord user to finish a browser step, such as an OAuth device flow or a CLI login URL, by direct message. " +
        "Send the https URL and any one-time code in this call; the user gets a Components v2 direct message with a link button, the code, and 完了 / キャンセル buttons, so neither ever appears in the conversation channel. " +
        "Use secret_request instead when you need a password or token back. Returns immediately; you receive a new message when the user finishes or cancels. " +
        "Pass verify when a read-only command proves the login works; the user sees the command in the DM and explicitly approves running it after pressing 完了. " +
        "Never paste the URL or code into your result or into the conversation.",
      parameters: Type.Object({
        service: Type.String({
          minLength: 1,
          maxLength: 32,
          pattern: AUTH_REQUEST_SERVICE_PATTERN.source,
        }),
        label: Type.String({ minLength: 1, maxLength: 80 }),
        reason: Type.String({ minLength: 1, maxLength: 1_500 }),
        url: Type.String({ minLength: 1, maxLength: AUTH_REQUEST_URL_MAX_LENGTH }),
        code: Type.Optional(Type.String({ minLength: 1, maxLength: AUTH_REQUEST_CODE_MAX_LENGTH })),
        verify: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: AUTH_REQUEST_VERIFY_MAX_LENGTH,
            description:
              "A single-line, read-only command that exits 0 only when the login works, such as `gh auth status`. " +
              "The user sees this command in the DM and explicitly approves running it after pressing 完了; " +
              "Klein runs it in your shell and reports the result to you. " +
              "It must be a single command without shell operators, must not modify anything, and must not print secrets.",
          }),
        ),
        expiresInMinutes: Type.Optional(
          Type.Integer({ minimum: 1, maximum: AUTH_REQUEST_MAX_TTL_MINUTES }),
        ),
      }),
      exposure: "deferred",
      async execute(
        _toolCallId,
        params,
      ): Promise<{
        content: { type: "text"; text: string }[];
        details: AuthRequestToolDetails;
      }> {
        const outcome = await dependencies.requests.requestAuth({
          userId: dependencies.userId,
          channelId: dependencies.channelId,
          accessScope: dependencies.accessScope,
          workerId: dependencies.workerId,
          service: params.service,
          label: params.label,
          reason: params.reason,
          url: params.url,
          ...(params.code !== undefined ? { code: params.code } : {}),
          ...(params.verify !== undefined ? { verify: params.verify } : {}),
          ...(params.expiresInMinutes !== undefined
            ? { expiresInMinutes: params.expiresInMinutes }
            : {}),
        });
        switch (outcome.kind) {
          case "requested":
            return {
              content: [
                {
                  type: "text",
                  text:
                    `Sent the ${params.service} auth step to the linked user by direct message. ` +
                    "You will receive a new message when the user finishes or cancels. Do not print the link or code here or wait in this turn. " +
                    (params.verify === undefined
                      ? "You passed no verify command, so the user's 完了 only means they finished the browser step; check the login with a real command before reporting success."
                      : `When the user presses 完了, Klein shows \`${params.verify}\` in the DM and runs it in your shell only after the user approves it, then tells you whether it succeeds.`),
                },
              ],
              details: { requestId: outcome.request.requestId, status: "requested" },
            };
          case "pending":
            return {
              content: [
                {
                  type: "text",
                  text:
                    `An auth step for ${params.service} is already pending with the linked user. ` +
                    "Wait for the user to finish or cancel it.",
                },
              ],
              details: { requestId: outcome.request.requestId, status: "pending" },
            };
          case "unavailable":
            return {
              content: [
                {
                  type: "text",
                  text:
                    "Could not send a direct message to the linked user, so the auth link was not delivered. " +
                    "They may have direct messages disabled. Report this to the conversation agent instead of posting the link in the channel.",
                },
              ],
              details: { status: "unavailable" },
            };
          case "invalid":
            throw new Error(outcome.message);
        }
        throw new Error("Unhandled auth request outcome.");
      },
    }),
  ];
}
