import type { AuthRequest, AuthVerification } from "../domain/auth-request";
import type { AuthRequestResolution } from "./auth-request-service";

/**
 * Why: the worker never receives a bare "done", because 完了 only proves the user
 * followed the browser step. The verification result decides what it may claim.
 */
export function formatConfirmedAuthRequest(
  request: AuthRequest,
  verification: AuthVerification,
): string {
  const header = `Auth step "${request.label}" (${request.service}) was marked done by the user.`;
  const command =
    request.verify === undefined ? "the verification command" : `\`${request.verify}\``;
  switch (verification.kind) {
    case "verified":
      return `${header} ${command} succeeds now (${describeOutput(verification.output)}). The login works; continue. The link and code were never shown in this conversation.`;
    case "failed":
      return `${header} ${command} still fails (${describeOutput(verification.output)}). Do not report success. Ask the user to retry, or send a new auth_request for this service.`;
    case "declined":
      return `${header} The user declined to run ${command}, so nothing was checked. Check the login with a real read-only command before telling anyone it works.`;
    case "not-configured":
      return `${header} No verification command was configured, so nothing was checked. Run a real read-only command in your shell before telling anyone the login works.`;
    case "unavailable":
      return `${header} Klein could not run the verification because ${verification.reason}. Check the login with a real read-only command before telling anyone it works.`;
  }
  throw new Error("Unhandled auth verification result.");
}

export function formatAuthResolutionMessage(
  request: AuthRequest,
  resolution: AuthRequestResolution,
): string {
  return resolution.kind === "confirmed"
    ? formatConfirmedAuthRequest(request, resolution.verification)
    : formatCancelledAuthRequest(request);
}

export function formatCancelledAuthRequest(request: AuthRequest): string {
  return `Auth step "${request.label}" (${request.service}) was dismissed by the user. Use auth_request again if the login is still needed, or report that the user declined.`;
}

function describeOutput(output: string): string {
  return output.length === 0 ? "no output" : `output: ${output}`;
}
