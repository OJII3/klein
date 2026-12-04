import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import {
  SITE_LOGIN_SERVICE_PATTERN,
  type SiteLoginOutcome,
} from "@modules/site-login/domain/site-login";

export interface SiteLoginEnsurer {
  ensureLogin(userId: string, service: string): Promise<SiteLoginOutcome>;
}

export interface SiteLoginToolDependencies {
  readonly logins: SiteLoginEnsurer;
  readonly userId: string;
}

interface SiteLoginToolDetails {
  readonly service: string;
  readonly status: "authenticated" | "approval-required" | "failed";
  readonly url?: string;
  readonly title?: string;
  readonly reusedSession?: boolean;
  readonly reason?: string;
}

export function createSiteLoginTools(
  dependencies: SiteLoginToolDependencies,
): readonly ToolDefinition[] {
  return [
    defineTool({
      name: "site_login",
      label: "Sign In to a Site",
      description:
        "Open or refresh the browser session for a site whose login the linked user saved with secret_request. " +
        "Use it before browsing a site that needs an account, or when a page shows a login form or returns 401/403. " +
        "It reuses a live session and otherwise fills the saved login in a hidden page; the credentials never appear in this conversation or in the result. " +
        "It signs in automatically at most once per call and never creates or reveals credentials. " +
        "If no usable login is saved, it returns approval-required and tells you which fields to request. The user saves credentials with fields loginUrl, username, password, and optionally verifyUrl or totpSecret.",
      parameters: Type.Object({
        service: Type.String({
          minLength: 1,
          maxLength: 32,
          pattern: SITE_LOGIN_SERVICE_PATTERN.source,
        }),
      }),
      exposure: "deferred",
      async execute(_toolCallId, params) {
        const outcome = await dependencies.logins.ensureLogin(dependencies.userId, params.service);
        return {
          content: [{ type: "text", text: formatOutcome(outcome) }],
          details: toDetails(outcome),
        };
      },
    }),
  ];
}

function formatOutcome(outcome: SiteLoginOutcome): string {
  switch (outcome.kind) {
    case "authenticated":
      return outcome.reusedSession
        ? `The saved ${outcome.service} session is still active at ${outcome.url} ("${outcome.title}"). Continue browsing with that session.`
        : `Signed in to ${outcome.service} at ${outcome.url} ("${outcome.title}"). The session is saved and reused on the next call.`;
    case "approval-required":
      return (
        `No usable login is saved for ${outcome.service}. Ask the linked user with secret_request, using service "${outcome.service}" ` +
        "and fields loginUrl, username, password, and optionally verifyUrl or totpSecret. Never ask for credentials in the conversation."
      );
    case "failed":
      return formatFailure(outcome);
  }
  throw new Error("Unhandled site login outcome.");
}

function formatFailure(outcome: Extract<SiteLoginOutcome, { readonly kind: "failed" }>): string {
  const where =
    outcome.url !== undefined
      ? ` It stopped at ${outcome.url}${outcome.title ? ` ("${outcome.title}")` : ""}.`
      : "";
  switch (outcome.reason) {
    case "totp-required":
      return `The ${outcome.service} login needs a verification code, but no TOTP secret is saved. Ask the linked user to update the saved login with a totpSecret field.${where}`;
    case "invalid-credentials":
      return `The saved login for ${outcome.service} is incomplete. Ask the linked user to save loginUrl, username, and password again with secret_request.${where}`;
    case "login-form-not-found":
      return `No supported login form was found at the saved login page for ${outcome.service}. Ask the linked user to check the loginUrl field.${where}`;
    case "login-rejected":
      return `The saved login for ${outcome.service} was not accepted. Ask the linked user to update the saved credentials with secret_request.${where}`;
    case "browser-unavailable":
      return `The browser for ${outcome.service} could not complete the sign-in. Try again later; if it keeps failing, report the problem.${where}`;
  }
  throw new Error("Unhandled site login failure.");
}

function toDetails(outcome: SiteLoginOutcome): SiteLoginToolDetails {
  switch (outcome.kind) {
    case "authenticated":
      return {
        service: outcome.service,
        status: "authenticated",
        url: outcome.url,
        title: outcome.title,
        reusedSession: outcome.reusedSession,
      };
    case "approval-required":
      return { service: outcome.service, status: "approval-required" };
    case "failed":
      return {
        service: outcome.service,
        status: "failed",
        reason: outcome.reason,
        ...(outcome.url !== undefined ? { url: outcome.url } : {}),
        ...(outcome.title !== undefined ? { title: outcome.title } : {}),
      };
  }
  throw new Error("Unhandled site login outcome.");
}
