import type { SecretRequest } from "../domain/secret-request";

export type SecretResolutionOutcome = "saved" | "cancelled";

export function formatSecretResolutionMessage(
  request: SecretRequest,
  outcome: SecretResolutionOutcome,
  siteLoginClaimed: boolean,
): string {
  if (outcome === "cancelled") {
    return `Secret "${request.label}" (${request.service}) input was cancelled. Use secret_request to ask again if needed.`;
  }
  if (siteLoginClaimed) {
    return `Login "${request.label}" (${request.service}) was saved. Use site_login to use it; the credentials stay out of shell commands and this conversation.`;
  }
  return `Secret "${request.label}" (${request.service}) was saved. Use secret_list to confirm it and secret_run to use it.`;
}
