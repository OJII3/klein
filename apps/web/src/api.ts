import { treaty } from "@elysia/eden";
import {
  DEFAULT_WEBUI_PORT,
  type ChannelsResponse,
  type ErrorResponse,
  type GuildsResponse,
  type DeletedResponse,
  type LocationFix,
  type LocationFixInput,
  type MemoryScope,
  type MemoryScopesResponse,
  type MetaResponse,
  type PinoViewerEvent,
  type ProactivityReport,
  type SavedResponse,
  type SharedMemoryGuild,
  type SharedMemoryScope,
  type SkillFileContent,
  type SkillsReport,
  type ToolUsageQuery,
  type ToolUsageReport,
  type UserMemoryResponse,
  type ViewerLogQuery,
  type ViewerPage,
  type ViewerSessionDetail,
  type ViewerSessionQuery,
  type ViewerSessionSummary,
  type WebUiApp,
} from "@klein/webui-api";

import { ApiError } from "./lib/api-error";

export { ApiError } from "./lib/api-error";

export type UserMemoryScope = { readonly type: "user"; readonly userId: string };

export type MemorySelection = MemoryScope | UserMemoryScope;

const apiOrigin =
  typeof window === "undefined" ? `http://127.0.0.1:${DEFAULT_WEBUI_PORT}` : window.location.origin;

const client = treaty<WebUiApp>(apiOrigin, { parseDate: false });

function isErrorResponse(value: unknown): value is ErrorResponse {
  if (typeof value !== "object" || value === null) return false;
  return (
    "status" in value &&
    typeof value.status === "number" &&
    "code" in value &&
    typeof value.code === "string" &&
    "message" in value &&
    typeof value.message === "string"
  );
}

function errorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  return "status" in error && typeof error.status === "number" ? error.status : undefined;
}

function errorValue(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return error;
  return "value" in error ? error.value : error;
}

function toApiError(error: unknown, fallbackStatus: number): ApiError {
  if (error instanceof ApiError) return error;
  const status = errorStatus(error) ?? fallbackStatus;
  const value = errorValue(error);
  if (isErrorResponse(value)) return new ApiError(value.status, value.code, value.message);
  if (isErrorResponse(error)) return new ApiError(error.status, error.code, error.message);
  const message =
    value instanceof Error
      ? value.message
      : typeof value === "string"
        ? value
        : error instanceof Error
          ? error.message
          : "API request failed";
  return new ApiError(status, "request_failed", message);
}

interface ApiResponse<T> {
  readonly data: T | null;
  readonly error: unknown;
  readonly status: number;
}

async function unwrap<T>(request: Promise<ApiResponse<T>>): Promise<T> {
  const response = await request;
  if (response.error !== null && response.error !== undefined) {
    throw toApiError(response.error, response.status);
  }
  if (response.data === null || response.data === undefined) {
    throw new ApiError(response.status, "empty_response", "API response was empty");
  }
  if (isErrorResponse(response.data)) {
    throw new ApiError(response.data.status, response.data.code, response.data.message);
  }
  return response.data;
}

function requestOptions(signal: AbortSignal | undefined): { fetch?: RequestInit } {
  return signal ? { fetch: { signal } } : {};
}

function compactQuery<T extends object>(query: T): T {
  const result = { ...query };
  for (const [key, value] of Object.entries(result)) {
    const entry: unknown = value;
    if (entry === undefined || entry === "") Reflect.deleteProperty(result, key);
  }
  return result;
}

function cleanLogsQuery(query: ViewerLogQuery): ViewerLogQuery {
  return compactQuery({ limit: 100, ...query });
}

function cleanSessionQuery(query: ViewerSessionQuery): ViewerSessionQuery {
  return compactQuery(query);
}

export function listLogs(
  query: ViewerLogQuery = {},
  signal?: AbortSignal,
): Promise<ViewerPage<PinoViewerEvent>> {
  return unwrap<ViewerPage<PinoViewerEvent>>(
    client.api.logs.get({ query: cleanLogsQuery(query), ...requestOptions(signal) }),
  );
}

export function listSessions(
  query: ViewerSessionQuery = {},
  signal?: AbortSignal,
): Promise<ViewerPage<ViewerSessionSummary>> {
  return unwrap<ViewerPage<ViewerSessionSummary>>(
    client.api.sessions.get({
      query: cleanSessionQuery({ limit: 100, ...query }),
      ...requestOptions(signal),
    }),
  );
}

export function listChannels(signal?: AbortSignal): Promise<ChannelsResponse> {
  return unwrap<ChannelsResponse>(client.api.channels.get(requestOptions(signal)));
}

export function listGuilds(signal?: AbortSignal): Promise<GuildsResponse> {
  return unwrap<GuildsResponse>(client.api.guilds.get(requestOptions(signal)));
}

export function getMeta(signal?: AbortSignal): Promise<MetaResponse> {
  return unwrap<MetaResponse>(client.api.meta.get(requestOptions(signal)));
}

export function getSession(
  sessionId: string,
  query: ViewerSessionQuery = {},
  signal?: AbortSignal,
): Promise<ViewerSessionDetail> {
  return unwrap<ViewerSessionDetail>(
    client.api.sessions({ sessionId }).get({
      query: cleanSessionQuery(query),
      ...requestOptions(signal),
    }),
  );
}

export function listMemoryScopes(signal?: AbortSignal): Promise<MemoryScopesResponse> {
  return unwrap<MemoryScopesResponse>(client.api.memory.get(requestOptions(signal)));
}

function cleanToolUsageQuery(query: ToolUsageQuery): ToolUsageQuery {
  return {
    ...compactQuery(query),
    tzOffsetMinutes: query.tzOffsetMinutes ?? -new Date().getTimezoneOffset(),
  };
}

export function getToolUsage(
  query: ToolUsageQuery = {},
  signal?: AbortSignal,
): Promise<ToolUsageReport> {
  return unwrap<ToolUsageReport>(
    client.api.tools.get({ query: cleanToolUsageQuery(query), ...requestOptions(signal) }),
  );
}

export function getSkills(signal?: AbortSignal): Promise<SkillsReport> {
  return unwrap<SkillsReport>(client.api.skills.get(requestOptions(signal)));
}

export function getSkillFile(
  name: string,
  path: string,
  signal?: AbortSignal,
): Promise<SkillFileContent> {
  return unwrap<SkillFileContent>(
    client.api.skills({ name }).file.get({ query: { path }, ...requestOptions(signal) }),
  );
}

export function getProactivity(signal?: AbortSignal): Promise<ProactivityReport> {
  return unwrap<ProactivityReport>(client.api.proactivity.get(requestOptions(signal)));
}

export function getLocationTrail(signal?: AbortSignal): Promise<LocationFix[]> {
  return unwrap<LocationFix[]>(client.api.location.trail.get(requestOptions(signal)));
}

export function recordLocationFix(input: LocationFixInput): Promise<LocationFix> {
  const body: LocationFixInput = {
    latitude: input.latitude,
    longitude: input.longitude,
    ...(input.accuracyMeters !== undefined ? { accuracyMeters: input.accuracyMeters } : {}),
    ...(input.headingDegrees !== undefined ? { headingDegrees: input.headingDegrees } : {}),
    ...(input.speedMetersPerSecond !== undefined
      ? { speedMetersPerSecond: input.speedMetersPerSecond }
      : {}),
  };
  return unwrap<LocationFix>(client.api.location.fixes.post(body));
}

export function getSharedMemory(guildId: string, signal?: AbortSignal): Promise<SharedMemoryGuild> {
  return unwrap<SharedMemoryGuild>(
    client.api.memory.guild({ guildId }).get(requestOptions(signal)),
  );
}

export function saveSharedMemoryFile(
  guildId: string,
  scope: SharedMemoryScope,
  content: string,
): Promise<SavedResponse> {
  return unwrap<SavedResponse>(client.api.memory.guild({ guildId }).file.put({ content, scope }));
}

export function deleteSharedMemoryFile(
  guildId: string,
  scope: SharedMemoryScope,
): Promise<DeletedResponse> {
  return unwrap<DeletedResponse>(client.api.memory.guild({ guildId }).file.delete({ scope }));
}

export function getUserMemory(userId: string, signal?: AbortSignal): Promise<UserMemoryResponse> {
  return unwrap<UserMemoryResponse>(client.api.memory.user({ userId }).get(requestOptions(signal)));
}

export function deleteUserMemory(userId: string): Promise<DeletedResponse> {
  return unwrap<DeletedResponse>(client.api.memory.user({ userId }).delete());
}

export function memoryScopeKey(scope: MemorySelection): string {
  if (scope.type === "user") return `user:${scope.userId}`;
  return `guild:${scope.guildId}`;
}

export function parseMemoryScopeKey(key: string | null): MemorySelection | null {
  if (key?.startsWith("guild:") && key.length > "guild:".length) {
    return { guildId: key.slice("guild:".length), type: "guild" };
  }
  if (key?.startsWith("user:") && key.length > "user:".length) {
    return { type: "user", userId: key.slice("user:".length) };
  }
  return null;
}
