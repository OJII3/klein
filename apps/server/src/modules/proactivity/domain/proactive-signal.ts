import { parseAccessScope, type AccessScope } from "@shared/kernel/access";
import { isRecord } from "@shared/kernel/type-guards";

import type { ProactiveDeliveryMode } from "./proactive-preferences";

export type ProactiveUrgency = "now" | "today" | "digest" | "silent";

export type ProactiveSignalStatus = "queued" | "surfaced" | "dismissed" | "expired";

export interface ProactiveSignal {
  readonly version: 1;
  readonly id: string;
  readonly channelId: string;
  readonly accessScope: AccessScope;
  /** Security: Persisted creator owner capability; older signals without it are treated as false. */
  readonly ownerFeaturesAllowed?: boolean;
  readonly audience: "owner" | "public";
  readonly source: { kind: "watch" | "worker" | "memory" | "connector" | "goal"; ref?: string };
  readonly topic: string;
  readonly title: string;
  readonly summary: string;
  readonly evidence?: { url?: string; text?: string };
  readonly urgency: ProactiveUrgency;
  readonly requestedMode?: ProactiveDeliveryMode;
  readonly dedupeKey: string;
  readonly observedAt: string;
  readonly expiresAt?: string;
  readonly status: ProactiveSignalStatus;
  readonly delivery?: {
    readonly mode: ProactiveDeliveryMode;
    readonly surfacedAt?: string;
    readonly messageIds?: readonly string[];
  };
}

const SIGNAL_STATUSES: readonly ProactiveSignalStatus[] = [
  "queued",
  "surfaced",
  "dismissed",
  "expired",
];

const URGENCIES: readonly ProactiveUrgency[] = ["now", "today", "digest", "silent"];

const SOURCE_KINDS: readonly ProactiveSignal["source"]["kind"][] = [
  "watch",
  "worker",
  "memory",
  "connector",
  "goal",
];

const DELIVERY_MODES: readonly ProactiveDeliveryMode[] = [
  "interrupt",
  "attach",
  "digest",
  "silent",
];

export type ProactiveSignalErrorCode =
  | "invalid_stored_signal_format"
  | "invalid_stored_signal"
  | "invalid_evidence"
  | "invalid_evidence_url"
  | "invalid_evidence_text"
  | "invalid_requested_mode"
  | "invalid_delivery"
  | "invalid_delivery_time"
  | "invalid_delivery_message_ids"
  | "invalid_signal_field";

// Format: domain errors carry only a machine-readable code; callers render English messages.
export class ProactiveSignalError extends Error {
  constructor(
    readonly code: ProactiveSignalErrorCode,
    readonly detail?: string,
  ) {
    super(code);
    this.name = "ProactiveSignalError";
  }
}

const URGENCY_LABELS: Readonly<Record<ProactiveUrgency, string>> = {
  now: "now",
  today: "today",
  digest: "digest",
  silent: "silent",
};

export function parseProactiveSignal(value: unknown): ProactiveSignal {
  if (!isRecord(value) || value.version !== 1) {
    throw new ProactiveSignalError("invalid_stored_signal_format");
  }

  const {
    id,
    channelId,
    ownerFeaturesAllowed,
    audience,
    source,
    topic,
    title,
    summary,
    urgency,
    dedupeKey,
    observedAt,
    status,
    evidence,
    delivery,
    requestedMode,
  } = value;
  const accessScope = parseAccessScope(value.accessScope);
  if (!isRecord(source)) {
    throw new ProactiveSignalError("invalid_stored_signal");
  }
  const sourceKind = source.kind;
  const sourceRef = source.ref;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof channelId !== "string" ||
    channelId.length === 0 ||
    accessScope === undefined ||
    (accessScope !== "public" && !/^(?:owner|user):\d+$/u.test(accessScope)) ||
    (ownerFeaturesAllowed !== undefined && typeof ownerFeaturesAllowed !== "boolean") ||
    (audience !== "owner" && audience !== "public") ||
    !isSourceKind(sourceKind) ||
    (sourceRef !== undefined && (typeof sourceRef !== "string" || sourceRef.length === 0)) ||
    typeof topic !== "string" ||
    topic.length === 0 ||
    typeof summary !== "string" ||
    summary.length === 0 ||
    !isUrgency(urgency) ||
    typeof dedupeKey !== "string" ||
    dedupeKey.length === 0 ||
    !isTimestamp(observedAt) ||
    !isSignalStatus(status)
  ) {
    throw new ProactiveSignalError("invalid_stored_signal");
  }

  const parsedEvidence = evidence === undefined ? undefined : parseEvidence(evidence);

  return {
    version: 1,
    id,
    channelId,
    accessScope,
    ...(ownerFeaturesAllowed !== undefined ? { ownerFeaturesAllowed } : {}),
    audience,
    source: {
      kind: sourceKind,
      ...(sourceRef !== undefined ? { ref: sourceRef } : {}),
    },
    topic,
    title: parseTitle(title, topic),
    summary,
    ...(parsedEvidence !== undefined ? { evidence: parsedEvidence } : {}),
    urgency,
    ...(requestedMode !== undefined ? { requestedMode: parseRequestedMode(requestedMode) } : {}),
    dedupeKey,
    observedAt,
    ...optionalTimestamp(value, "expiresAt"),
    status,
    ...(delivery !== undefined ? { delivery: parseDelivery(delivery) } : {}),
  };
}

export function createSignalDedupeKey(input: {
  sourceKind: ProactiveSignal["source"]["kind"];
  sourceRef?: string;
  topic: string;
  evidence?: ProactiveSignal["evidence"];
}): string {
  return JSON.stringify([
    input.sourceKind,
    normalizeInlineText(input.sourceRef ?? ""),
    normalizeInlineText(input.topic).toLowerCase(),
    normalizeInlineText(input.evidence?.url ?? ""),
    normalizeInlineText(input.evidence?.text ?? "").toLowerCase(),
  ]);
}

export function markSignalSurfaced(
  signal: ProactiveSignal,
  mode: ProactiveDeliveryMode,
  now: number,
  messageIds?: readonly string[],
): ProactiveSignal {
  const messageIdsToKeep = messageIds ?? signal.delivery?.messageIds;
  return {
    ...signal,
    status: "surfaced",
    delivery: {
      mode,
      surfacedAt: new Date(now).toISOString(),
      ...(messageIdsToKeep !== undefined && messageIdsToKeep.length > 0
        ? { messageIds: [...messageIdsToKeep] }
        : {}),
    },
  };
}

export function markSignalDismissed(signal: ProactiveSignal, _now: number): ProactiveSignal {
  return { ...signal, status: "dismissed" };
}

export function markSignalExpired(signal: ProactiveSignal, _now: number): ProactiveSignal {
  return { ...signal, status: "expired" };
}

export function isSignalExpired(signal: ProactiveSignal, now: number): boolean {
  return signal.expiresAt !== undefined && Date.parse(signal.expiresAt) <= now;
}

const SIGNAL_SUMMARY_DISPLAY_LIMIT = 240;

export function formatSignal(signal: ProactiveSignal): string {
  const url = signal.evidence?.url !== undefined ? ` ${signal.evidence.url}` : "";
  const summary = truncateDisplayText(
    normalizeInlineText(signal.summary),
    SIGNAL_SUMMARY_DISPLAY_LIMIT,
  );
  return `[${normalizeInlineText(signal.title)}] ${summary} (${normalizeInlineText(signal.topic)} / ${
    URGENCY_LABELS[signal.urgency]
  })${url}`;
}

function truncateDisplayText(value: string, limit: number): string {
  const chars = Array.from(value);
  if (chars.length <= limit) return value;
  return `${chars.slice(0, limit).join("")}…`;
}

function parseEvidence(value: unknown): NonNullable<ProactiveSignal["evidence"]> | undefined {
  if (!isRecord(value)) throw new ProactiveSignalError("invalid_evidence");
  const url = optionalNonEmptyString(value.url);
  const text = optionalNonEmptyString(value.text);
  if (value.url !== undefined && url === undefined)
    throw new ProactiveSignalError("invalid_evidence_url");
  if (value.text !== undefined && text === undefined) {
    throw new ProactiveSignalError("invalid_evidence_text");
  }
  if (url === undefined && text === undefined) return undefined;
  return {
    ...(url !== undefined ? { url } : {}),
    ...(text !== undefined ? { text } : {}),
  };
}

function parseTitle(value: unknown, topic: string): string {
  if (value === undefined) return normalizeInlineText(topic);
  if (typeof value !== "string") {
    throw new ProactiveSignalError("invalid_stored_signal");
  }
  const title = normalizeInlineText(value);
  if (title.length === 0) {
    throw new ProactiveSignalError("invalid_stored_signal");
  }
  return title;
}

function parseRequestedMode(value: unknown): ProactiveDeliveryMode {
  if (!isDeliveryMode(value)) throw new ProactiveSignalError("invalid_requested_mode");
  return value;
}

function parseDelivery(value: unknown): NonNullable<ProactiveSignal["delivery"]> {
  if (!isRecord(value)) throw new ProactiveSignalError("invalid_delivery");
  const { mode, surfacedAt, messageIds } = value;
  if (!isDeliveryMode(mode)) throw new ProactiveSignalError("invalid_delivery");
  if (surfacedAt !== undefined && !isTimestamp(surfacedAt)) {
    throw new ProactiveSignalError("invalid_delivery_time");
  }
  if (
    messageIds !== undefined &&
    (!Array.isArray(messageIds) ||
      messageIds.length === 0 ||
      !messageIds.every((id): id is string => typeof id === "string" && id.length > 0))
  ) {
    throw new ProactiveSignalError("invalid_delivery_message_ids");
  }
  return {
    mode,
    ...(surfacedAt !== undefined ? { surfacedAt } : {}),
    ...(messageIds !== undefined ? { messageIds: [...messageIds] } : {}),
  };
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isSourceKind(value: unknown): value is ProactiveSignal["source"]["kind"] {
  return SOURCE_KINDS.some((candidate) => candidate === value);
}

function isUrgency(value: unknown): value is ProactiveUrgency {
  return URGENCIES.some((candidate) => candidate === value);
}

function isSignalStatus(value: unknown): value is ProactiveSignalStatus {
  return SIGNAL_STATUSES.some((candidate) => candidate === value);
}

function isDeliveryMode(value: unknown): value is ProactiveDeliveryMode {
  return DELIVERY_MODES.some((candidate) => candidate === value);
}

function optionalTimestamp(value: Record<string, unknown>, key: string): Record<string, string> {
  const entry = value[key];
  if (entry === undefined) return {};
  if (!isTimestamp(entry)) throw new ProactiveSignalError("invalid_signal_field", key);
  return { [key]: entry };
}

function optionalNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function normalizeInlineText(value: string): string {
  return value.replaceAll(/\s+/gu, " ").trim();
}
