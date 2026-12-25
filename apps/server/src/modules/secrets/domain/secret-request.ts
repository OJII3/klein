import type { AccessScope } from "@shared/kernel/access";

import type { SecretField } from "./secret";

export interface SecretRequest {
  readonly requestId: string;
  readonly userId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly workerId: string;
  readonly service: string;
  readonly label: string;
  readonly reason: string;
  readonly fields: readonly SecretField[];
  readonly allowedCommands: readonly string[];
  readonly createdAt: string;
  readonly expiresAt: string;
  /** Why: Set after the direct message is sent, so later outcomes can edit it. */
  readonly dmChannelId?: string;
  readonly dmMessageId?: string;
}

export interface SecretRequestDraft {
  readonly userId: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  readonly workerId: string;
  readonly service: string;
  readonly label: string;
  readonly reason: string;
  readonly fields: readonly SecretField[];
  readonly allowedCommands: readonly string[];
  readonly expiresInMinutes?: number;
}

export function isSecretRequestExpired(request: SecretRequest, now = Date.now()): boolean {
  const expiresAt = Date.parse(request.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}
