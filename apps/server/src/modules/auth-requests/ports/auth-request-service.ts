import type { AuthRequest, AuthRequestDraft, AuthVerification } from "../domain/auth-request";

export type { AuthRequest, AuthRequestDraft, AuthVerification } from "../domain/auth-request";

export type AuthRequestCreationOutcome =
  | { readonly kind: "requested"; readonly request: AuthRequest }
  | { readonly kind: "pending"; readonly request: AuthRequest }
  | { readonly kind: "invalid"; readonly message: string };

export type AuthRequestOutcome = AuthRequestCreationOutcome | { readonly kind: "unavailable" };

export type AuthPendingLookup =
  | { readonly kind: "pending"; readonly request: AuthRequest }
  | { readonly kind: "expired" }
  | { readonly kind: "missing" };

export type AuthRequestDecision = "confirmed" | "cancelled";
export type AuthVerificationDecision = "run" | "skip";

/** Why: a confirmation is only meaningful together with its verification, so the
 * two travel as one value and a cancelled request carries none. */
export type AuthRequestResolution =
  | { readonly kind: "confirmed"; readonly verification: AuthVerification }
  | { readonly kind: "cancelled" };

export type AuthRequestDecisionOutcome =
  | AuthRequestResolution
  | { readonly kind: "verification-required"; readonly request: AuthRequest }
  | { readonly kind: "expired" }
  | { readonly kind: "missing" }
  | { readonly kind: "forbidden" };

/** Why: delivery is a separate port so the lifecycle runs without Discord. */
export interface AuthRequestLifecycle {
  createPending(draft: AuthRequestDraft): Promise<AuthRequestCreationOutcome>;
  lookupPending(requestId: string): Promise<AuthPendingLookup>;
  attachMessage(requestId: string, dmChannelId: string, dmMessageId: string): Promise<void>;
  abandon(requestId: string): Promise<void>;
  decide(
    requestId: string,
    userId: string,
    decision: AuthRequestDecision,
  ): Promise<AuthRequestDecisionOutcome>;
  decideVerification(
    requestId: string,
    userId: string,
    decision: AuthVerificationDecision,
  ): Promise<AuthRequestDecisionOutcome>;
}

/** Why: the worker decides the auth step; reaching Discord is a second step. */
export interface AuthRequestIntake {
  requestAuth(draft: AuthRequestDraft): Promise<AuthRequestOutcome>;
}
