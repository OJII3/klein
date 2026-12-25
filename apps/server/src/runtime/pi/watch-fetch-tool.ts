import type { CodemodeJsonSchema } from "@earendil-works/pi-codemode";

import type { WatchTool } from "@modules/scheduling/ports/watch-tool";
import { isRecord } from "@shared/kernel/type-guards";

const MAX_URLS = 10;
const MAX_CONTENT_BYTES = 64 * 1_024;

export interface WatchFetchEntry {
  readonly url: string;
  readonly title: string;
  readonly content: string;
  readonly status?: number;
  readonly error: string | null;
}

export interface WatchFetchCoreResult {
  readonly urls: readonly WatchFetchEntry[];
}

export interface WatchFetchCore {
  fetchContent(
    params: { url?: string; urls?: string[]; mode?: "raw" | "readable" },
    signal?: AbortSignal,
  ): Promise<WatchFetchCoreResult>;
}

const fetchContentSchema: CodemodeJsonSchema = {
  type: "object",
  properties: {
    url: { type: "string", description: "URL to fetch." },
    urls: {
      type: "array",
      items: { type: "string" },
      maxItems: MAX_URLS,
      description: "URLs to fetch in parallel.",
    },
    mode: {
      type: "string",
      enum: ["raw", "readable"],
      description:
        "raw returns the exact text; readable extracts the main article text from HTML. Watch scripts default to raw.",
    },
  },
  additionalProperties: false,
};

const fetchContentOutputSchema: CodemodeJsonSchema = {
  type: "object",
  properties: {
    urls: {
      type: "array",
      items: {
        type: "object",
        properties: {
          url: { type: "string" },
          title: { type: "string" },
          content: { type: "string" },
          status: { type: "number" },
          error: {
            type: ["string", "null"],
            description: "Why this URL failed; null on success.",
          },
        },
        required: ["url", "title", "content", "error"],
      },
    },
  },
  required: ["urls"],
};

export interface WatchFetchToolOptions {
  readonly agentDir: string;
  readonly loadCore?: (agentDir: string) => Promise<WatchFetchCore>;
}

/**
 * External: The watch-script fetch tool. It reuses the self-managed web fetch core,
 * which is GET-only and applies its SSRF, redirect, and size policies.
 * The core loads on the first watch check, so normal sessions do not pay for it.
 */
export function createWatchFetchTool(options: WatchFetchToolOptions): WatchTool {
  const loadCore = options.loadCore ?? loadWatchFetchCore;
  let core: Promise<WatchFetchCore> | undefined;
  return createWatchFetchToolFromCore(() => {
    core ??= loadCore(options.agentDir).catch((error) => {
      // Why: Do not cache a failed load: a transient failure should not disable watches until restart.
      core = undefined;
      throw error;
    });
    return core;
  });
}

export function createWatchFetchToolFromCore(
  core: WatchFetchCore | (() => Promise<WatchFetchCore>),
): WatchTool {
  const getCore = typeof core === "function" ? core : async () => core;
  return {
    name: "fetch_content",
    description:
      "Fetch URLs as text with a plain HTTP GET. This is the watch subset of the session's `fetch_content`: only `url`, `urls`, and `mode` (`raw` or `readable`) are accepted. No auth, cookies, proxy, JavaScript, or prompt/answer modes. X/Twitter status URLs are fetched through their public API. Returns `{ urls: [{ url, title, content, status, error }] }`; `content` is truncated to 64 KiB per URL, per-URL failures are in `error`, and the call fails only when every URL fails.",
    inputSchema: fetchContentSchema,
    outputSchema: fetchContentOutputSchema,
    async execute(args, { signal }) {
      const params = normalizeFetchArgs(args);
      const result = await (await getCore()).fetchContent(params, signal);
      const entries = result.urls;
      if (entries.length === 0) {
        throw new Error("fetch_content returned no content.");
      }
      const urls = entries.map((entry) => {
        const item: {
          url: string;
          title: string;
          content: string;
          status?: number;
          error: string | null;
        } = {
          url: entry.url || params.url || params.urls?.[0] || "",
          title: entry.title,
          content: truncateUtf8(entry.content, MAX_CONTENT_BYTES),
          error: entry.error,
        };
        if (entry.status !== undefined) {
          item.status = entry.status;
        }
        return item;
      });
      const failed = urls.filter((entry) => entry.error !== null);
      if (failed.length === urls.length) {
        throw new Error(failed.map((entry) => `${entry.url}: ${entry.error}`).join("\n"));
      }
      return { urls };
    },
  };
}

function normalizeFetchArgs(value: unknown): {
  url?: string;
  urls?: string[];
  mode: "raw" | "readable";
} {
  if (!isRecord(value)) {
    throw new Error("fetch_content requires an arguments object.");
  }
  const url = typeof value.url === "string" ? value.url.trim() : undefined;
  const urls = Array.isArray(value.urls)
    ? value.urls.flatMap((entry) =>
        typeof entry === "string" && entry.trim() ? [entry.trim()] : [],
      )
    : undefined;
  const hasUrl = url !== undefined && url.length > 0;
  const hasUrls = urls !== undefined && urls.length > 0;
  if (hasUrl && hasUrls) {
    throw new Error("fetch_content accepts either `url` or `urls`, not both.");
  }
  const targets = hasUrls && urls ? urls : hasUrl && url ? [url] : [];
  if (targets.length === 0) {
    throw new Error("fetch_content requires either `url` or `urls`.");
  }
  if (targets.length > MAX_URLS) {
    throw new Error(`fetch_content supports at most ${MAX_URLS} URLs per call.`);
  }
  for (const target of targets) {
    let parsed: URL;
    try {
      parsed = new URL(target);
    } catch {
      throw new Error(`Invalid URL: ${target}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("fetch_content only supports http and https URLs.");
    }
  }
  const mode = value.mode ?? "raw";
  if (mode !== "raw" && mode !== "readable") {
    throw new Error('fetch_content mode must be "raw" or "readable".');
  }
  return {
    ...(hasUrls && urls ? { urls } : hasUrl && url ? { url } : {}),
    mode,
  };
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const truncated = Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8");
  return truncated.replace(/\uFFFD$/u, "");
}

async function loadWatchFetchCore(_agentDir: string): Promise<WatchFetchCore> {
  const { createWebFetchCore } = await import("@klein/pi-web");
  return createWebFetchCore();
}
