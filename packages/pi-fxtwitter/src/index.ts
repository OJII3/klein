import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

const FXTWITTER_API_BASE_URL = "https://api.fxtwitter.com/2/status";
const DEFAULT_TOOL_NAME = "fetch_content";
const X_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);
const STATUS_PATH_PATTERN = /^\/(?:[^/]+\/)?status\/(\d{2,20})(?:\/(?:photo|video)\/\d+)?\/?$/i;

export interface FxtwitterFetchOptions {
  readonly toolName?: string;
}

export function toFxTwitterApiUrl(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  if (!X_HOSTNAMES.has(url.hostname.toLowerCase())) return undefined;
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;

  const match = url.pathname.match(STATUS_PATH_PATTERN);
  if (!match) return undefined;

  return `${FXTWITTER_API_BASE_URL}/${match[1]}`;
}

export function rewriteFxtwitterFetchInput(input: Record<string, unknown>): void {
  if (typeof input.url === "string") {
    input.url = toFxTwitterApiUrl(input.url) ?? input.url;
  }

  if (Array.isArray(input.urls)) {
    input.urls = input.urls.map((value: unknown) =>
      typeof value === "string" ? (toFxTwitterApiUrl(value) ?? value) : value,
    );
  }
}

export function createFxtwitterFetchExtension(
  options: FxtwitterFetchOptions = {},
): ExtensionFactory {
  const toolName = options.toolName ?? DEFAULT_TOOL_NAME;
  return (pi) => {
    pi.on("tool_call", (event) => {
      if (event.toolName !== toolName) return;

      rewriteFxtwitterFetchInput(event.input);
    });
  };
}

export default createFxtwitterFetchExtension;
