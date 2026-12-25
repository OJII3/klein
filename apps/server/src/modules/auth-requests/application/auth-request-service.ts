import { randomUUID } from "node:crypto";
import type { Logger } from "pino";

import { accessScopeUserId } from "@shared/kernel/access";

import {
  AUTH_REQUEST_DEFAULT_TTL_MINUTES,
  isAuthRequestExpired,
  normalizeAuthRequestCode,
  normalizeAuthRequestVerify,
  validateAuthRequestDraft,
  type AuthRequest,
  type AuthRequestDraft,
  type AuthVerification,
} from "../domain/auth-request";
import type { AuthRequestStore } from "../ports/auth-request-store";

import type {
  AuthPendingLookup,
  AuthRequestCreationOutcome,
  AuthRequestDecision,
  AuthRequestDecisionOutcome,
  AuthRequestIntake,
  AuthRequestLifecycle,
  AuthRequestOutcome,
  AuthRequestResolution,
  AuthVerificationDecision,
} from "../ports/auth-request-service";

export type {
  AuthPendingLookup,
  AuthRequestCreationOutcome,
  AuthRequestDecision,
  AuthRequestDecisionOutcome,
  AuthRequestIntake,
  AuthRequestLifecycle,
  AuthRequestOutcome,
  AuthRequestResolution,
  AuthVerificationDecision,
};

export interface AuthRequestServiceDependencies {
  readonly requests: AuthRequestStore;
  readonly verify?: (request: AuthRequest) => Promise<AuthVerification>;
  readonly onResolved?: (request: AuthRequest, resolution: AuthRequestResolution) => Promise<void>;
  readonly now?: () => Date;
  readonly logger?: Logger;
}

/**
 * Security: only the user who owns the conversation can answer a prompt, and a
 * prompt carries no credential, so nothing is stored once it is answered.
 */
export class AuthRequestService implements AuthRequestLifecycle {
  private readonly now: () => Date;

  constructor(private readonly dependencies: AuthRequestServiceDependencies) {
    this.now = dependencies.now ?? (() => new Date());
  }

  async load(): Promise<void> {
    await this.dependencies.requests.load();
    const now = this.now().getTime();
    for (const request of this.dependencies.requests.list()) {
      if (isAuthRequestExpired(request, now)) {
        await this.dependencies.requests.remove(request.requestId);
      }
    }
  }

  async createPending(draft: AuthRequestDraft): Promise<AuthRequestCreationOutcome> {
    if (accessScopeUserId(draft.accessScope) !== draft.userId) {
      return {
        kind: "invalid",
        message: "The request user does not match the conversation scope.",
      };
    }
    if (draft.channelId.length === 0 || draft.workerId.length === 0) {
      return { kind: "invalid", message: "A request needs a channel and a worker." };
    }
    const problem = validateAuthRequestDraft(draft);
    if (problem) return { kind: "invalid", message: problem };

    const existing = this.dependencies.requests
      .list()
      .find(
        (request) =>
          request.userId === draft.userId &&
          request.service === draft.service &&
          request.workerId === draft.workerId,
      );
    if (existing) {
      if (!isAuthRequestExpired(existing, this.now().getTime())) {
        return { kind: "pending", request: existing };
      }
      await this.dependencies.requests.remove(existing.requestId);
    }

    const now = this.now();
    const { expiresInMinutes, code, verify, ...rest } = draft;
    const normalizedCode = code === undefined ? undefined : normalizeAuthRequestCode(code);
    const normalizedVerify = normalizeAuthRequestVerify(verify);
    const request: AuthRequest = {
      requestId: randomUUID(),
      ...rest,
      ...(normalizedCode === undefined ? {} : { code: normalizedCode }),
      ...(normalizedVerify === undefined ? {} : { verify: normalizedVerify }),
      label: draft.label.trim(),
      reason: draft.reason.trim(),
      createdAt: now.toISOString(),
      expiresAt: new Date(
        now.getTime() + (expiresInMinutes ?? AUTH_REQUEST_DEFAULT_TTL_MINUTES) * 60 * 1_000,
      ).toISOString(),
    };
    await this.dependencies.requests.save(request);
    return { kind: "requested", request };
  }

  async lookupPending(requestId: string): Promise<AuthPendingLookup> {
    const request = this.dependencies.requests
      .list()
      .find((candidate) => candidate.requestId === requestId);
    if (!request) return { kind: "missing" };
    if (isAuthRequestExpired(request, this.now().getTime())) {
      await this.dependencies.requests.remove(requestId);
      return { kind: "expired" };
    }
    return { kind: "pending", request };
  }

  async attachMessage(requestId: string, dmChannelId: string, dmMessageId: string): Promise<void> {
    const request = this.dependencies.requests
      .list()
      .find((candidate) => candidate.requestId === requestId);
    if (!request) return;
    await this.dependencies.requests.save({ ...request, dmChannelId, dmMessageId });
  }

  async abandon(requestId: string): Promise<void> {
    await this.dependencies.requests.remove(requestId);
  }

  async decide(
    requestId: string,
    userId: string,
    decision: AuthRequestDecision,
  ): Promise<AuthRequestDecisionOutcome> {
    const pending = await this.lookupPending(requestId);
    if (pending.kind === "missing") return { kind: "missing" };
    if (pending.kind === "expired") return { kind: "expired" };
    if (pending.request.userId !== userId) return { kind: "forbidden" };

    if (decision === "cancelled") {
      await this.dependencies.requests.remove(requestId);
      const resolution: AuthRequestResolution = { kind: "cancelled" };
      await this.notify(pending.request, resolution);
      return resolution;
    }

    if (pending.request.awaitingVerificationApproval === true) {
      return { kind: "verification-required", request: pending.request };
    }
    if (pending.request.verify !== undefined && this.dependencies.verify !== undefined) {
      await this.dependencies.requests.save({
        ...pending.request,
        awaitingVerificationApproval: true,
      });
      return { kind: "verification-required", request: pending.request };
    }

    await this.dependencies.requests.remove(requestId);
    const resolution: AuthRequestResolution = {
      kind: "confirmed",
      verification: await this.verify(pending.request),
    };
    await this.notify(pending.request, resolution);
    return resolution;
  }

  async decideVerification(
    requestId: string,
    userId: string,
    decision: AuthVerificationDecision,
  ): Promise<AuthRequestDecisionOutcome> {
    const pending = await this.lookupPending(requestId);
    if (pending.kind === "missing") return { kind: "missing" };
    if (pending.kind === "expired") return { kind: "expired" };
    if (pending.request.userId !== userId) return { kind: "forbidden" };
    if (pending.request.awaitingVerificationApproval !== true) return { kind: "missing" };

    await this.dependencies.requests.remove(requestId);
    const verification: AuthVerification =
      decision === "run" ? await this.verify(pending.request) : { kind: "declined" };
    const resolution: AuthRequestResolution = { kind: "confirmed", verification };
    await this.notify(pending.request, resolution);
    return resolution;
  }

  private async verify(request: AuthRequest): Promise<AuthVerification> {
    if (request.verify === undefined || this.dependencies.verify === undefined) {
      return { kind: "not-configured" };
    }
    try {
      return await this.dependencies.verify(request);
    } catch (error) {
      this.dependencies.logger?.warn(
        { err: error, event: "auth_request_verify_failed", requestId: request.requestId },
        "Failed to verify an auth request",
      );
      return { kind: "unavailable", reason: "the verification command could not be run" };
    }
  }

  private async notify(request: AuthRequest, resolution: AuthRequestResolution): Promise<void> {
    if (!this.dependencies.onResolved) return;
    try {
      await this.dependencies.onResolved(request, resolution);
    } catch (error) {
      this.dependencies.logger?.warn(
        { err: error, event: "auth_request_notification_failed", requestId: request.requestId },
        "Failed to notify the worker that an auth request was resolved",
      );
    }
  }
}
