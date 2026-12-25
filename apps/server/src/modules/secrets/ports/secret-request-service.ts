import type { SecretSummary, SecretValues } from "../domain/secret";
import type { SecretRequest, SecretRequestDraft } from "../domain/secret-request";

export type { SecretRequest, SecretRequestDraft } from "../domain/secret-request";

export type SecretRequestCreationOutcome =
  | { readonly kind: "requested"; readonly request: SecretRequest }
  | { readonly kind: "pending"; readonly request: SecretRequest }
  | { readonly kind: "invalid"; readonly message: string };

export type SecretRequestOutcome = SecretRequestCreationOutcome | { readonly kind: "unavailable" };

export type SecretPendingLookup =
  | { readonly kind: "pending"; readonly request: SecretRequest }
  | { readonly kind: "expired" }
  | { readonly kind: "missing" };

export type SecretSubmissionOutcome =
  | { readonly kind: "saved"; readonly secret: SecretSummary }
  | { readonly kind: "cancelled" }
  | { readonly kind: "expired" }
  | { readonly kind: "missing" }
  | { readonly kind: "forbidden" }
  | { readonly kind: "invalid"; readonly message: string };

export interface SecretRequestLifecycle {
  createPending(draft: SecretRequestDraft): Promise<SecretRequestCreationOutcome>;
  lookupPending(requestId: string): Promise<SecretPendingLookup>;
  attachMessage(requestId: string, dmChannelId: string, dmMessageId: string): Promise<void>;
  abandon(requestId: string): Promise<void>;
  complete(
    requestId: string,
    userId: string,
    values: Readonly<Record<string, string>>,
  ): Promise<SecretSubmissionOutcome>;
  cancel(requestId: string, userId: string): Promise<SecretSubmissionOutcome>;
}

export interface SecretQuery {
  list(userId: string): Promise<readonly SecretSummary[]>;
  read(userId: string, service: string): Promise<SecretValues | undefined>;
  delete(userId: string, service: string): Promise<boolean>;
}

export interface SecretRequestIntake {
  requestSecret(draft: SecretRequestDraft): Promise<SecretRequestOutcome>;
}

export interface SecretSiteLoginIntake {
  claims(fields: SecretRequest["fields"]): boolean;
  save(
    request: SecretRequest,
    values: Readonly<Record<string, string>>,
    updatedAt: string,
  ): Promise<boolean>;
}
