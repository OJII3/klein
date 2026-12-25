import { lookup as dnsLookup } from "node:dns/promises";
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions as HttpRequestOptions,
} from "node:http";
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from "node:https";
import { isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

import { toFxTwitterApiUrl } from "./fxtwitter";

export const MAX_FETCH_URLS = 10;
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;
export const DEFAULT_FETCH_MAX_BYTES = 2 * 1_024 * 1_024;
export const MAX_REDIRECTS = 5;
export const DEFAULT_FETCH_USER_AGENT = "KleinWebFetch/1.0";

const ACCEPT_HEADER =
  "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.9,application/json;q=0.9,*/*;q=0.5";
const ACCEPT_ENCODING = "identity";
const CREDENTIALS_ERROR =
  "URLs with a username or password are not supported. Remove the credentials from the URL and try again.";
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

export type WebFetchMode = "raw" | "readable";

export interface WebFetchRequest {
  readonly url?: string;
  readonly urls?: readonly string[];
  readonly mode?: WebFetchMode;
}

export interface WebFetchEntry {
  readonly url: string;
  readonly title: string;
  readonly content: string;
  readonly status?: number;
  readonly error: string | null;
}

export interface WebFetchResult {
  readonly urls: readonly WebFetchEntry[];
}

export interface DnsAddress {
  readonly address: string;
  readonly family: number;
}

export type DnsLookup = (hostname: string) => Promise<readonly DnsAddress[]>;

export interface WebFetchInit extends RequestInit {
  readonly pinnedAddresses?: readonly DnsAddress[];
}

export type WebFetchFn = (input: string | URL | Request, init?: WebFetchInit) => Promise<Response>;

export interface WebFetchCoreOptions {
  readonly fetch?: WebFetchFn;
  readonly lookup?: DnsLookup;
  readonly validateAddress?: (address: string) => boolean;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
  readonly userAgent?: string;
}

export interface WebFetchCore {
  fetchContent(request: WebFetchRequest, signal?: AbortSignal): Promise<WebFetchResult>;
}

interface ResolvedFetchOptions {
  readonly fetch: WebFetchFn;
  readonly lookup: DnsLookup;
  readonly validateAddress: (address: string) => boolean;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly userAgent: string;
}

type ContentEncoding = "identity" | "gzip" | "deflate" | "br";

export interface TimeoutSignal {
  readonly signal: AbortSignal;
  readonly timedOut: () => boolean;
  readonly dispose: () => void;
}

type PinnedLookup = NonNullable<HttpRequestOptions["lookup"]>;

class FetchFailure extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "FetchFailure";
  }
}

const defaultLookup: DnsLookup = async (hostname) => {
  const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
  return addresses.map((entry) => ({ address: entry.address, family: entry.family }));
};

export function createTimeoutSignal(timeoutMs: number, parent?: AbortSignal): TimeoutSignal {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref();
  const onAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) controller.abort(parent.reason);
    else parent.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onAbort);
    },
  };
}

export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("Aborted");
}

export function normalizeWhitespace(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

export function normalizeReadableText(text: string): string {
  const lines = text
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n")
    .map((line) => line.replaceAll(/[^\S\n]+/gu, " ").trim());
  return lines
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
}

export function createWebFetchCore(options: WebFetchCoreOptions = {}): WebFetchCore {
  const resolved: ResolvedFetchOptions = {
    fetch: options.fetch ?? nodeFetch,
    lookup: options.lookup ?? defaultLookup,
    validateAddress: options.validateAddress ?? isPrivateAddress,
    timeoutMs: options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? DEFAULT_FETCH_MAX_BYTES,
    maxRedirects: options.maxRedirects ?? MAX_REDIRECTS,
    userAgent: options.userAgent ?? DEFAULT_FETCH_USER_AGENT,
  };
  return {
    async fetchContent(request, signal) {
      const targets = resolveTargets(request);
      const mode = request.mode ?? "readable";
      if (mode !== "raw" && mode !== "readable") {
        throw new Error('fetch_content mode must be "raw" or "readable".');
      }
      const urls = await Promise.all(
        targets.map((target) => fetchOne(target, mode, resolved, signal)),
      );
      return { urls };
    },
  };
}

function resolveTargets(request: WebFetchRequest): string[] {
  const urls = (request.urls ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const single = request.url?.trim();
  const hasUrl = single !== undefined && single.length > 0;
  const hasUrls = urls.length > 0;
  if (hasUrl && hasUrls) {
    throw new Error(
      `Provide either \`url\` or \`urls\`, not both. Pass one URL in \`url\` or up to ${MAX_FETCH_URLS} URLs in \`urls\`.`,
    );
  }
  const targets = hasUrls ? urls : hasUrl && single ? [single] : [];
  if (targets.length === 0) {
    throw new Error("Provide at least one URL to fetch. Pass a URL in `url` or `urls`.");
  }
  if (targets.length > MAX_FETCH_URLS) {
    throw new Error(
      `fetch_content supports at most ${MAX_FETCH_URLS} URLs per call. Split the URLs across multiple calls.`,
    );
  }
  return targets;
}

async function fetchOne(
  target: string,
  mode: WebFetchMode,
  options: ResolvedFetchOptions,
  parentSignal?: AbortSignal,
): Promise<WebFetchEntry> {
  const fail = (error: string, status?: number): WebFetchEntry => ({
    url: target,
    title: "",
    content: "",
    ...(status !== undefined ? { status } : {}),
    error,
  });

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return fail(`Invalid URL: ${target}. Pass a full http:// or https:// URL.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fail(
      `Only http and https URLs are supported: ${target}. Use an http:// or https:// URL.`,
    );
  }
  if (hasCredentials(parsed)) {
    return fail(CREDENTIALS_ERROR);
  }

  const fetchTarget = toFxTwitterApiUrl(target) ?? target;
  let fetchUrl: URL;
  try {
    fetchUrl = new URL(fetchTarget);
  } catch {
    return fail(`Invalid URL: ${target}. Pass a full http:// or https:// URL.`);
  }

  const timeout = createTimeoutSignal(options.timeoutMs, parentSignal);
  try {
    const response = await fetchWithRedirects(fetchUrl, options, timeout);
    if (timeout.signal.aborted) {
      await cancelResponseBody(response);
      throw abortReason(timeout.signal);
    }
    const status = response.status;
    if (status < 200 || status >= 300) {
      await cancelResponseBody(response);
      return fail(httpErrorMessage(status), status);
    }

    const contentType = response.headers.get("content-type") ?? "";
    const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    const declaredHtml = mime === "text/html" || mime === "application/xhtml+xml";
    if (mime.length > 0 && !declaredHtml && !isTextualContentType(mime)) {
      await cancelResponseBody(response);
      return fail(
        `Unsupported content type: ${mime}. Only text, HTML, JSON, and XML responses are supported.`,
        status,
      );
    }

    let encoding: ContentEncoding;
    try {
      encoding = normalizeContentEncoding(response.headers.get("content-encoding"));
    } catch (error) {
      await cancelResponseBody(response);
      throw error;
    }
    const compressedBytes = await readBodyBytes(response, options.maxBytes, timeout.signal);
    if (timeout.signal.aborted) throw abortReason(timeout.signal);
    const bytes = decompressBytes(compressedBytes, encoding, options.maxBytes);
    const text = decodeBytes(bytes, charsetFromContentType(contentType));
    const isHtml =
      declaredHtml || ((mime.length === 0 || mime === "text/plain") && looksLikeHtml(text));
    if (isHtml && mode === "readable") {
      const readable = extractReadable(text);
      return { url: target, title: readable.title, content: readable.content, status, error: null };
    }
    const title = isHtml ? extractHtmlTitle(text) : "";
    return { url: target, title, content: text, status, error: null };
  } catch (error) {
    if (parentSignal?.aborted) throw abortReason(parentSignal);
    if (timeout.timedOut()) {
      return fail(
        `Fetch timed out after ${options.timeoutMs}ms. Try again later or continue without this page.`,
      );
    }
    if (error instanceof FetchFailure) return fail(error.message);
    return fail(`Fetch failed: ${errorMessage(error)}. Check the URL or network and try again.`);
  } finally {
    timeout.dispose();
  }
}

async function fetchWithRedirects(
  initialUrl: URL,
  options: ResolvedFetchOptions,
  timeout: TimeoutSignal,
): Promise<Response> {
  let current = initialUrl;
  for (let redirects = 0; ; redirects += 1) {
    // Security: Validate every hop and pin the validated addresses for the connection.
    const pinnedAddresses = await validateFetchUrl(current, options, timeout.signal);
    if (timeout.signal.aborted) throw abortReason(timeout.signal);
    const response = await options.fetch(current.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "user-agent": options.userAgent,
        accept: ACCEPT_HEADER,
        "accept-encoding": ACCEPT_ENCODING,
      },
      signal: timeout.signal,
      pinnedAddresses,
    });
    if (timeout.signal.aborted) {
      await cancelResponseBody(response);
      throw abortReason(timeout.signal);
    }
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    await cancelResponseBody(response);
    if (redirects >= options.maxRedirects) {
      throw new FetchFailure(
        `Too many redirects (max ${options.maxRedirects}). Use the final URL directly if you know it.`,
      );
    }
    let next: URL;
    try {
      next = new URL(location, current);
    } catch (error) {
      throw new FetchFailure(
        `Invalid redirect URL: ${location}. Use a full http:// or https:// URL.`,
        { cause: error },
      );
    }
    if (next.protocol !== "http:" && next.protocol !== "https:") {
      throw new FetchFailure(
        `Only http and https URLs are supported: ${next.toString()}. Use an http:// or https:// URL.`,
      );
    }
    if (hasCredentials(next)) {
      throw new FetchFailure(CREDENTIALS_ERROR);
    }
    current = next;
  }
}

async function validateFetchUrl(
  url: URL,
  options: ResolvedFetchOptions,
  signal: AbortSignal,
): Promise<readonly DnsAddress[]> {
  if (signal.aborted) throw abortReason(signal);
  const host = normalizeHost(url.hostname).replace(/\.$/u, "");
  if (host.length === 0) {
    throw new FetchFailure("Invalid URL: missing hostname. Pass a full http:// or https:// URL.");
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    throw new FetchFailure(
      `Blocked local hostname: ${host}. Only public http:// or https:// URLs can be fetched.`,
    );
  }
  const literalFamily = isIP(host);
  if (literalFamily !== 0) {
    if (options.validateAddress(host)) {
      throw new FetchFailure(
        `Blocked private address: ${host}. Only public http:// or https:// URLs can be fetched.`,
      );
    }
    return [{ address: host, family: literalFamily }];
  }
  let addresses: readonly DnsAddress[];
  try {
    addresses = await raceWithAbort(options.lookup(host), signal);
  } catch (error) {
    if (signal.aborted) throw abortReason(signal);
    throw new FetchFailure(`Could not resolve host: ${host}. Check the URL or network.`, {
      cause: error,
    });
  }
  if (signal.aborted) throw abortReason(signal);
  if (addresses.length === 0) {
    throw new FetchFailure(`Could not resolve host: ${host}. Check the URL or network.`);
  }
  for (const entry of addresses) {
    if (options.validateAddress(entry.address)) {
      throw new FetchFailure(
        `Blocked private address: ${host} resolves to ${entry.address}. Only public http:// or https:// URLs can be fetched.`,
      );
    }
  }
  return addresses;
}

function hasCredentials(url: URL): boolean {
  return url.username.length > 0 || url.password.length > 0;
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([promise, aborted]).finally(() => {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  });
}

function normalizeHost(hostname: string): string {
  let host = hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  const zoneIndex = host.indexOf("%");
  if (zoneIndex !== -1) host = host.slice(0, zoneIndex);
  return host;
}

function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateIpv4(address);
  if (version === 6) return isPrivateIpv6(address);
  return true;
}

const BLOCKED_IPV4_RANGES: readonly { readonly network: number; readonly prefixLength: number }[] =
  [
    { network: ipv4ToNumber([0, 0, 0, 0]), prefixLength: 8 },
    { network: ipv4ToNumber([10, 0, 0, 0]), prefixLength: 8 },
    { network: ipv4ToNumber([100, 64, 0, 0]), prefixLength: 10 },
    { network: ipv4ToNumber([127, 0, 0, 0]), prefixLength: 8 },
    { network: ipv4ToNumber([169, 254, 0, 0]), prefixLength: 16 },
    { network: ipv4ToNumber([172, 16, 0, 0]), prefixLength: 12 },
    { network: ipv4ToNumber([192, 0, 0, 0]), prefixLength: 24 },
    { network: ipv4ToNumber([192, 0, 2, 0]), prefixLength: 24 },
    { network: ipv4ToNumber([192, 88, 99, 0]), prefixLength: 24 },
    { network: ipv4ToNumber([192, 168, 0, 0]), prefixLength: 16 },
    { network: ipv4ToNumber([198, 18, 0, 0]), prefixLength: 15 },
    { network: ipv4ToNumber([198, 51, 100, 0]), prefixLength: 24 },
    { network: ipv4ToNumber([203, 0, 113, 0]), prefixLength: 24 },
    { network: ipv4ToNumber([224, 0, 0, 0]), prefixLength: 4 },
    { network: ipv4ToNumber([240, 0, 0, 0]), prefixLength: 4 },
  ];

function isPrivateIpv4(address: string): boolean {
  const octets = parseIpv4(address);
  if (!octets) return true;
  const value = ipv4ToNumber(octets);
  return BLOCKED_IPV4_RANGES.some((range) => inIpv4Range(value, range.network, range.prefixLength));
}

function parseIpv4(address: string): readonly [number, number, number, number] | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return undefined;
    const value = Number(part);
    if (value > 255) return undefined;
    numbers.push(value);
  }
  return [numbers[0] ?? 0, numbers[1] ?? 0, numbers[2] ?? 0, numbers[3] ?? 0];
}

function ipv4ToNumber(octets: readonly [number, number, number, number]): number {
  const [a, b, c, d] = octets;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function inIpv4Range(value: number, network: number, prefixLength: number): boolean {
  const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  return (value & mask) >>> 0 === (network & mask) >>> 0;
}

const BLOCKED_IPV6_RANGES: readonly (readonly [bigint, number])[] = [
  ipv6Range("::", 96),
  ipv6Range("::ffff:0:0", 96),
  ipv6Range("64:ff9b::", 96),
  ipv6Range("64:ff9b:1::", 48),
  ipv6Range("100::", 64),
  ipv6Range("2001::", 32),
  ipv6Range("2001:2::", 48),
  ipv6Range("2001:10::", 28),
  ipv6Range("2001:20::", 28),
  ipv6Range("2001:db8::", 32),
  ipv6Range("2002::", 16),
  ipv6Range("3fff::", 20),
  ipv6Range("fc00::", 7),
  ipv6Range("fe80::", 10),
  ipv6Range("fec0::", 10),
  ipv6Range("ff00::", 8),
];

function isPrivateIpv6(address: string): boolean {
  const value = parseIpv6(address);
  if (value === undefined) return true;
  return BLOCKED_IPV6_RANGES.some(([network, prefixLength]) =>
    inIpv6Range(value, network, prefixLength),
  );
}

function ipv6Range(prefix: string, prefixLength: number): readonly [bigint, number] {
  const network = parseIpv6(prefix);
  if (network === undefined) throw new Error(`Invalid IPv6 prefix: ${prefix}`);
  return [network, prefixLength];
}

function parseIpv6(address: string): bigint | undefined {
  const withoutZone = address.split("%")[0]?.toLowerCase() ?? "";
  if (withoutZone.length === 0) return undefined;
  let working = withoutZone;
  const lastColon = working.lastIndexOf(":");
  const tail = lastColon >= 0 ? working.slice(lastColon + 1) : working;
  if (tail.includes(".")) {
    if (lastColon < 0) return undefined;
    const octets = parseIpv4(tail);
    if (!octets) return undefined;
    const [a, b, c, d] = octets;
    const high = ((a << 8) | b).toString(16);
    const low = ((c << 8) | d).toString(16);
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const groups = expandIpv6Groups(working);
  if (!groups) return undefined;
  let value = 0n;
  for (const group of groups) {
    value = (value << 16n) | BigInt(group);
  }
  return value;
}

function expandIpv6Groups(address: string): number[] | undefined {
  const doubleColonIndex = address.indexOf("::");
  if (doubleColonIndex === -1) {
    const parts = address.split(":");
    if (parts.length !== 8) return undefined;
    const groups: number[] = [];
    for (const part of parts) {
      const value = parseHextet(part);
      if (value === undefined) return undefined;
      groups.push(value);
    }
    return groups;
  }
  if (address.indexOf("::", doubleColonIndex + 2) !== -1) return undefined;
  const headText = address.slice(0, doubleColonIndex);
  const tailText = address.slice(doubleColonIndex + 2);
  const headParts = headText.length === 0 ? [] : headText.split(":");
  const tailParts = tailText.length === 0 ? [] : tailText.split(":");
  if (headParts.length + tailParts.length > 7) return undefined;
  const groups: number[] = [];
  for (const part of headParts) {
    const value = parseHextet(part);
    if (value === undefined) return undefined;
    groups.push(value);
  }
  const missing = 8 - headParts.length - tailParts.length;
  for (let index = 0; index < missing; index += 1) groups.push(0);
  for (const part of tailParts) {
    const value = parseHextet(part);
    if (value === undefined) return undefined;
    groups.push(value);
  }
  return groups;
}

function parseHextet(part: string): number | undefined {
  if (!/^[0-9a-f]{1,4}$/u.test(part)) return undefined;
  return Number.parseInt(part, 16);
}

function inIpv6Range(value: bigint, network: bigint, prefixLength: number): boolean {
  const shift = BigInt(128 - prefixLength);
  return value >> shift === network >> shift;
}

export function createPinnedLookup(addresses: readonly DnsAddress[]): PinnedLookup {
  return (_hostname, options, callback) => {
    const family = options.family;
    const candidates =
      family === 4 || family === 6
        ? addresses.filter((entry) => entry.family === family)
        : addresses;
    if (options.all) {
      callback(
        null,
        candidates.map((entry) => ({ address: entry.address, family: entry.family })),
      );
      return;
    }
    const first = candidates[0];
    if (!first) {
      callback(Object.assign(new Error("No pinned address"), { code: "ENOTFOUND" }), "");
      return;
    }
    callback(null, first.address, first.family);
  };
}

function toUrl(input: string | URL | Request): URL {
  if (input instanceof URL) return input;
  if (typeof input === "string") return new URL(input);
  return new URL(input.url);
}

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  const record: Record<string, string> = {};
  new Headers(headers).forEach((value, key) => {
    record[key] = value;
  });
  return record;
}

function headersFromNode(headers: IncomingHttpHeaders): Headers {
  const result = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) result.append(key, item);
    } else {
      result.append(key, value);
    }
  }
  return result;
}

function toWebResponse(response: IncomingMessage): Response {
  const status = response.statusCode ?? 0;
  if (status < 200 || status > 599) {
    response.destroy();
    throw new FetchFailure(
      `HTTP ${status}: invalid response status. Try again later or continue without this page.`,
    );
  }
  const headers = headersFromNode(response.headers);
  if (status === 204 || status === 205 || status === 304) {
    response.resume();
    return new Response(null, { status, headers });
  }
  return new Response(nodeBodyToWebStream(response), { status, headers });
}

function nodeBodyToWebStream(response: IncomingMessage): ReadableStream<Uint8Array> {
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;
  let finished = false;

  function cleanup(): void {
    response.removeListener("data", onData);
    response.removeListener("end", onEnd);
    response.removeListener("error", onError);
    response.removeListener("aborted", onAborted);
    response.removeListener("close", onClose);
  }

  function onData(chunk: Buffer): void {
    if (finished || !controllerRef) return;
    try {
      controllerRef.enqueue(new Uint8Array(chunk));
      if ((controllerRef.desiredSize ?? 0) <= 0) response.pause();
    } catch {
      // Why: The reader may have canceled between the data event and this enqueue.
      finished = true;
      cleanup();
      response.destroy();
    }
  }

  function onEnd(): void {
    if (finished) return;
    finished = true;
    cleanup();
    try {
      controllerRef?.close();
    } catch {
      // Why: The reader may have canceled between the last chunk and the end event.
    }
  }

  function onError(error: unknown): void {
    if (finished) return;
    finished = true;
    cleanup();
    try {
      controllerRef?.error(error);
    } catch {
      // Why: The reader may have canceled before the response stream errored.
    }
  }

  function onAborted(): void {
    onError(new Error("Response aborted"));
  }

  function onClose(): void {
    if (finished) return;
    onError(new Error("Response closed before the body ended"));
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      response.on("data", onData);
      response.on("end", onEnd);
      response.on("error", onError);
      response.on("aborted", onAborted);
      response.on("close", onClose);
    },
    pull() {
      if (!finished) response.resume();
    },
    cancel() {
      if (finished) return;
      finished = true;
      cleanup();
      response.destroy();
    },
  });
}

const nodeFetch: WebFetchFn = async (input, init) => {
  const url = toUrl(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchFailure(
      `Only http and https URLs are supported: ${url.toString()}. Use an http:// or https:// URL.`,
    );
  }
  if (hasCredentials(url)) {
    throw new FetchFailure(CREDENTIALS_ERROR);
  }
  const pinnedAddresses = init?.pinnedAddresses;
  const host = normalizeHost(url.hostname).replace(/\.$/u, "");
  if (!pinnedAddresses || pinnedAddresses.length === 0) {
    throw new FetchFailure(`Could not resolve host: ${host}. Check the URL or network.`);
  }
  const requestOptions: HttpsRequestOptions = {
    method: "GET",
    headers: headersToRecord(init?.headers),
    signal: init?.signal ?? undefined,
    lookup: createPinnedLookup(pinnedAddresses),
  };
  if (url.protocol === "https:" && isIP(host) === 0) {
    requestOptions.servername = host;
  }
  return await new Promise<Response>((resolve, reject) => {
    const onResponse = (response: IncomingMessage) => {
      try {
        resolve(toWebResponse(response));
      } catch (error) {
        reject(error);
      }
    };
    const request =
      url.protocol === "https:"
        ? httpsRequest(url, requestOptions, onResponse)
        : httpRequest(url, requestOptions, onResponse);
    request.on("error", (error) => reject(error));
    request.end();
  });
};

async function cancelResponseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function readBodyBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const body = response.body;
  if (!body) {
    if (signal.aborted) throw abortReason(signal);
    return new Uint8Array();
  }
  if (signal.aborted) {
    await body.cancel().catch(() => undefined);
    throw abortReason(signal);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      if (signal.aborted) throw abortReason(signal);
      const { done, value } = await reader.read();
      if (signal.aborted) throw abortReason(signal);
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new FetchFailure(
          `Response exceeds ${maxBytes} bytes. Try a smaller page or continue without this page.`,
        );
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Why: The stream failure already explains the fetch error; releasing a locked reader must not mask it.
    }
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function normalizeContentEncoding(value: string | null): ContentEncoding {
  const encoding = (value ?? "").trim().toLowerCase();
  if (encoding === "" || encoding === "identity") return "identity";
  if (encoding === "gzip" || encoding === "x-gzip") return "gzip";
  if (encoding === "deflate") return "deflate";
  if (encoding === "br") return "br";
  throw new FetchFailure(
    `Unsupported content encoding: ${encoding}. Only identity, gzip, deflate, and br are supported.`,
  );
}

function decompressBytes(
  bytes: Uint8Array,
  encoding: ContentEncoding,
  maxBytes: number,
): Uint8Array {
  if (encoding === "identity") return bytes;
  try {
    const options = { maxOutputLength: maxBytes };
    if (encoding === "gzip") return new Uint8Array(gunzipSync(bytes, options));
    if (encoding === "deflate") return new Uint8Array(inflateSync(bytes, options));
    return new Uint8Array(brotliDecompressSync(bytes, options));
  } catch (error) {
    if (isBufferTooLargeError(error)) {
      throw new FetchFailure(
        `Response exceeds ${maxBytes} bytes after decompression. Try a smaller page or continue without this page.`,
      );
    }
    throw new FetchFailure(
      `Could not decompress ${encoding} response. Try again later or continue without this page.`,
      { cause: error },
    );
  }
}

function isBufferTooLargeError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE";
}

function charsetFromContentType(contentType: string): string {
  const match = /charset\s*=\s*"?([^";\s]+)"?/iu.exec(contentType);
  return match?.[1] ?? "utf-8";
}

function decodeBytes(bytes: Uint8Array, charset: string): string {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset, { fatal: false });
  } catch {
    decoder = new TextDecoder("utf-8", { fatal: false });
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function isTextualContentType(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/ecmascript" ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  );
}

function looksLikeHtml(text: string): boolean {
  const sample = text.trimStart().slice(0, 1_024).toLowerCase();
  if (!sample.startsWith("<")) return false;
  return /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<title[\s>]|<meta[\s>]|<article[\s>]|<main[\s>]|<div[\s>]|<p[\s>]|<h[1-6][\s>]|<section[\s>]|<ul[\s>]|<ol[\s>]|<table[\s>]/u.test(
    sample,
  );
}

function httpErrorMessage(status: number): string {
  if (status === 401 || status === 403) {
    return `HTTP ${status}: access was denied; try a browser tool if available, or continue without this page.`;
  }
  if (status === 404 || status === 410) {
    return `HTTP ${status}: the page was not found; check the URL.`;
  }
  if (status === 429) {
    return `HTTP ${status}: the server is rate-limiting requests; try again later.`;
  }
  if (status >= 500) {
    return `HTTP ${status}: the server failed; try again later.`;
  }
  return `HTTP ${status}: the request failed; check the URL or continue without this page.`;
}

interface ReadableContent {
  readonly title: string;
  readonly content: string;
}

function extractReadable(html: string): ReadableContent {
  try {
    const { document } = parseHTML(html);
    const documentTitle = normalizeWhitespace(document.title ?? "");
    try {
      const article = new Readability(document).parse();
      if (article?.content || article?.textContent?.trim()) {
        const content = extractArticleContent(article);
        if (content.length > 0) {
          return {
            title: normalizeWhitespace(article.title ?? "") || documentTitle,
            content,
          };
        }
      }
    } catch {
      // Why: Readability can reject malformed markup; fall back to stripped text instead of failing the fetch.
    }
    return { title: documentTitle, content: extractFallbackText(html) };
  } catch {
    return { title: "", content: normalizeReadableText(html) };
  }
}

function extractArticleContent(article: {
  readonly content?: string | null;
  readonly textContent?: string | null;
}): string {
  if (typeof article.content === "string" && article.content.length > 0) {
    const text = extractTextFromHtmlFragment(article.content);
    if (text.length > 0) return text;
  }
  return normalizeReadableText(article.textContent ?? "");
}

function extractTextFromHtmlFragment(html: string): string {
  try {
    const { document } = parseHTML(html);
    const root = document.documentElement ?? document.body;
    if (!root) return "";
    return normalizeReadableText(extractTextWithBreaks(root));
  } catch {
    return normalizeReadableText(html.replaceAll(/<[^>]*>/gu, " "));
  }
}

function extractFallbackText(html: string): string {
  try {
    const { document } = parseHTML(html);
    const root = document.body ?? document.documentElement;
    if (!root) return "";
    return normalizeReadableText(extractTextWithBreaks(root));
  } catch {
    return normalizeReadableText(html.replaceAll(/<[^>]*>/gu, " "));
  }
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === 1 && "tagName" in node;
}

function extractTextWithBreaks(root: Node): string {
  const parts: string[] = [];
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (!isElementNode(node)) return;
    const tag = node.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") return;
    if (tag === "br") {
      parts.push("\n");
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) parts.push("\n");
    for (const child of node.childNodes) visit(child);
    if (block) parts.push("\n");
  };
  visit(root);
  return parts.join("");
}

function extractHtmlTitle(html: string): string {
  try {
    const { document } = parseHTML(html);
    return normalizeWhitespace(document.title ?? "");
  } catch {
    return "";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
