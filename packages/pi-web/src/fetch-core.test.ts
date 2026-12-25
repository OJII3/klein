import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import test from "node:test";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";

import { createPinnedLookup } from "./fetch-core";
import {
  createWebFetchCore,
  type DnsAddress,
  type DnsLookup,
  type WebFetchCore,
  type WebFetchCoreOptions,
  type WebFetchFn,
  type WebFetchInit,
  type WebFetchRequest,
} from "./index";

const PUBLIC_ADDRESSES: readonly DnsAddress[] = [{ address: "93.184.216.34", family: 4 }];
const PUBLIC_LOOKUP: DnsLookup = async () => PUBLIC_ADDRESSES;
const PRIVATE_LOOKUP: DnsLookup = async () => [{ address: "10.0.0.5", family: 4 }];
const MIXED_LOOKUP: DnsLookup = async () => [
  { address: "93.184.216.34", family: 4 },
  { address: "192.168.0.10", family: 4 },
];
const FAILING_LOOKUP: DnsLookup = async () => {
  throw new Error("ENOTFOUND");
};
const PER_HOST_LOOKUP: DnsLookup = async (hostname) =>
  hostname.startsWith("private")
    ? [{ address: "10.0.0.2", family: 4 }]
    : [{ address: "93.184.216.34", family: 4 }];
const REDIRECT_LOOKUP: DnsLookup = async (hostname) =>
  hostname === "other.example"
    ? [{ address: "93.184.216.35", family: 4 }]
    : [{ address: "93.184.216.34", family: 4 }];

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly pinnedAddresses: readonly DnsAddress[] | undefined;
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function createFetchSpy(
  handler: (url: string, init: WebFetchInit | undefined) => Response | Promise<Response>,
): { fetch: WebFetchFn; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetch: WebFetchFn = async (input, init) => {
    const url = urlOf(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      pinnedAddresses: init?.pinnedAddresses,
    });
    return handler(url, init);
  };
  return { fetch, calls };
}

function createResponse(
  body: BodyInit | null,
  options: {
    readonly status?: number;
    readonly contentType?: string;
    readonly headers?: Record<string, string>;
  } = {},
): Response {
  const headers: Record<string, string> = { ...options.headers };
  if (options.contentType !== undefined) headers["content-type"] = options.contentType;
  return new Response(body, { status: options.status ?? 200, headers });
}

function createTestCore(overrides: Partial<WebFetchCoreOptions> = {}): WebFetchCore {
  return createWebFetchCore({
    fetch: async () =>
      createResponse("ok", { status: 200, contentType: "text/plain; charset=utf-8" }),
    lookup: PUBLIC_LOOKUP,
    ...overrides,
  });
}

function createDeferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolveCallback: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    resolveCallback = resolve;
  });
  return {
    promise,
    resolve: () => {
      resolveCallback?.();
    },
  };
}

async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Expected a TCP server address");
  }
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Timed out waiting for the local test server")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function callLookup(
  lookup: ReturnType<typeof createPinnedLookup>,
  options: { readonly all?: boolean; readonly family?: number },
): Promise<{ readonly address: string | readonly DnsAddress[]; readonly family?: number }> {
  return new Promise((resolve, reject) => {
    lookup("example.com", options, (error, address, family) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ address, family });
    });
  });
}

const hangingFetch: WebFetchFn = (_input, init) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
      once: true,
    });
  });

const rejectWhenAbortedFetch: WebFetchFn = (_input, init) => {
  if (init?.signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise(() => {});
};

const perUrlFetch: WebFetchFn = async (input) => {
  const url = urlOf(input);
  return createResponse(`body for ${url}`, { contentType: "text/plain" });
};

const invalidCharsetFetch: WebFetchFn = async () =>
  new Response("hello", {
    status: 200,
    headers: { "content-type": "text/plain; charset=unknown-charset" },
  });
const exactSizeFetch: WebFetchFn = async () =>
  createResponse("12345", { contentType: "text/plain" });
const plainTextFetch: WebFetchFn = async () => new Response("plain body", { status: 200 });
const noContentFetch: WebFetchFn = async () => new Response(null, { status: 204 });
const emptyHtmlFetch: WebFetchFn = async () =>
  new Response("", { status: 200, headers: { "content-type": "text/html" } });
const unsupportedEncodingFetch: WebFetchFn = async () =>
  createResponse("encoded", {
    contentType: "text/plain",
    headers: { "content-encoding": "compress" },
  });
const gzipBombFetch: WebFetchFn = async () =>
  new Response(new Uint8Array(gzipSync(Buffer.from("a".repeat(5_000)))), {
    status: 200,
    headers: { "content-type": "text/plain", "content-encoding": "gzip" },
  });

test("validates fetch requests", async () => {
  const { fetch, calls } = createFetchSpy(() =>
    createResponse("ok", { contentType: "text/plain" }),
  );
  const core = createTestCore({ fetch });

  await assert.rejects(core.fetchContent({}), /at least one URL/u);
  await assert.rejects(
    core.fetchContent({
      urls: Array.from({ length: 11 }, (_, index) => `https://example.com/${index}`),
    }),
    /at most 10 URLs/u,
  );
  await assert.rejects(
    core.fetchContent({
      url: "https://example.com/",
      urls: ["https://example.com/other"],
    }),
    /either `url` or `urls`, not both/u,
  );
  const badModeRequest: WebFetchRequest = { url: "https://example.com/" };
  Object.defineProperty(badModeRequest, "mode", { value: "answer", enumerable: true });
  await assert.rejects(core.fetchContent(badModeRequest), /mode must be "raw" or "readable"/u);

  const invalid = await core.fetchContent({ url: "not a url" });
  assert.equal(
    invalid.urls[0]?.error,
    "Invalid URL: not a url. Pass a full http:// or https:// URL.",
  );

  const scheme = await core.fetchContent({ url: "file:///etc/passwd" });
  assert.match(scheme.urls[0]?.error ?? "", /Only http and https URLs are supported/u);

  const credentials = await core.fetchContent({ url: "http://user:pass@example.com/" });
  assert.equal(
    credentials.urls[0]?.error,
    "URLs with a username or password are not supported. Remove the credentials from the URL and try again.",
  );

  assert.equal(calls.length, 0);
});

test("blocks localhost and private address literals", async () => {
  const { fetch, calls } = createFetchSpy(() =>
    createResponse("secret", { contentType: "text/plain" }),
  );
  const core = createTestCore({ fetch });
  const blocked = [
    "http://localhost/",
    "http://foo.localhost/",
    "http://127.0.0.1/",
    "http://10.1.2.3/",
    "http://169.254.169.254/latest/meta-data",
    "http://172.16.0.1/",
    "http://192.168.1.1/",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://[fc00::1]/",
    "http://[::ffff:127.0.0.1]/",
  ];

  for (const url of blocked) {
    const result = await core.fetchContent({ url });
    assert.match(result.urls[0]?.error ?? "", /Blocked/u, url);
  }
  assert.equal(calls.length, 0);

  const publicLiteral = await core.fetchContent({ url: "http://93.184.216.34/", mode: "raw" });
  assert.equal(publicLiteral.urls[0]?.error, null);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.pinnedAddresses, [{ address: "93.184.216.34", family: 4 }]);
});

test("blocks DNS results that are not public", async () => {
  const { fetch, calls } = createFetchSpy(() =>
    createResponse("secret", { contentType: "text/plain" }),
  );
  const result = await createTestCore({ fetch, lookup: PRIVATE_LOOKUP }).fetchContent({
    url: "https://internal.example/",
  });
  assert.equal(
    result.urls[0]?.error,
    "Blocked private address: internal.example resolves to 10.0.0.5. Only public http:// or https:// URLs can be fetched.",
  );

  const mixed = await createTestCore({ fetch, lookup: MIXED_LOOKUP }).fetchContent({
    url: "https://mixed.example/",
  });
  assert.match(
    mixed.urls[0]?.error ?? "",
    /Blocked private address: mixed\.example resolves to 192\.168\.0\.10/u,
  );

  const unresolved = await createTestCore({ fetch, lookup: FAILING_LOOKUP }).fetchContent({
    url: "https://missing.example/",
  });
  assert.equal(
    unresolved.urls[0]?.error,
    "Could not resolve host: missing.example. Check the URL or network.",
  );
  assert.equal(calls.length, 0);
});

test("allows injected address validation for local test servers", async () => {
  const { fetch } = createFetchSpy(() => createResponse("allowed", { contentType: "text/plain" }));
  const result = await createTestCore({
    fetch,
    lookup: PRIVATE_LOOKUP,
    validateAddress: () => false,
  }).fetchContent({ url: "https://internal.example/", mode: "raw" });
  assert.equal(result.urls[0]?.content, "allowed");
  assert.equal(result.urls[0]?.error, null);
});

test("follows public redirects and validates every hop", async () => {
  const { fetch, calls } = createFetchSpy((url) => {
    if (url === "https://example.com/start") {
      return createResponse(null, {
        status: 302,
        headers: { location: "https://other.example/next" },
      });
    }
    return createResponse("final body", { contentType: "text/plain" });
  });
  const result = await createTestCore({ fetch, lookup: REDIRECT_LOOKUP }).fetchContent({
    url: "https://example.com/start",
    mode: "raw",
  });
  assert.equal(result.urls[0]?.content, "final body");
  assert.equal(result.urls[0]?.error, null);
  assert.deepEqual(
    calls.map((call) => call.url),
    ["https://example.com/start", "https://other.example/next"],
  );
  assert.deepEqual(calls[0]?.pinnedAddresses, [{ address: "93.184.216.34", family: 4 }]);
  assert.deepEqual(calls[1]?.pinnedAddresses, [{ address: "93.184.216.35", family: 4 }]);
  assert.equal(calls[0]?.method, "GET");
  assert.equal(calls[0]?.headers.get("user-agent"), "KleinWebFetch/1.0");
  assert.equal(calls[0]?.headers.get("accept-encoding"), "identity");

  const blockedRedirect = createFetchSpy(() =>
    createResponse(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }),
  );
  const blocked = await createTestCore({ fetch: blockedRedirect.fetch }).fetchContent({
    url: "https://example.com/redirect",
  });
  assert.equal(
    blocked.urls[0]?.error,
    "Blocked private address: 127.0.0.1. Only public http:// or https:// URLs can be fetched.",
  );
  assert.equal(blockedRedirect.calls.length, 1);

  const loop = createFetchSpy((url) =>
    createResponse(null, { status: 302, headers: { location: url } }),
  );
  const tooMany = await createTestCore({ fetch: loop.fetch }).fetchContent({
    url: "https://example.com/loop",
  });
  assert.equal(
    tooMany.urls[0]?.error,
    "Too many redirects (max 5). Use the final URL directly if you know it.",
  );
  assert.equal(loop.calls.length, 6);
});

test("follows 301, 303, 307, and 308 redirects", async () => {
  for (const status of [301, 303, 307, 308]) {
    const { fetch, calls } = createFetchSpy((url) => {
      if (url === "https://example.com/start") {
        return createResponse(null, {
          status,
          headers: { location: "https://example.com/next" },
        });
      }
      return createResponse(`body for ${status}`, { contentType: "text/plain" });
    });
    const result = await createTestCore({ fetch }).fetchContent({
      url: "https://example.com/start",
      mode: "raw",
    });
    assert.equal(result.urls[0]?.content, `body for ${status}`);
    assert.equal(result.urls[0]?.error, null);
    assert.equal(calls.length, 2);
  }
});

test("reports missing, malformed, and non-http redirect locations", async () => {
  const missing = createFetchSpy(() => createResponse(null, { status: 301 }));
  const missingResult = await createTestCore({ fetch: missing.fetch }).fetchContent({
    url: "https://example.com/start",
  });
  assert.equal(missingResult.urls[0]?.status, 301);
  assert.match(missingResult.urls[0]?.error ?? "", /^HTTP 301:/u);

  const malformed = createFetchSpy(() =>
    createResponse(null, { status: 302, headers: { location: "http://[invalid" } }),
  );
  const malformedResult = await createTestCore({ fetch: malformed.fetch }).fetchContent({
    url: "https://example.com/start",
  });
  assert.match(malformedResult.urls[0]?.error ?? "", /^Invalid redirect URL:/u);

  const nonHttp = createFetchSpy(() =>
    createResponse(null, { status: 302, headers: { location: "file:///etc/passwd" } }),
  );
  const nonHttpResult = await createTestCore({ fetch: nonHttp.fetch }).fetchContent({
    url: "https://example.com/start",
  });
  assert.match(nonHttpResult.urls[0]?.error ?? "", /Only http and https URLs are supported/u);

  const credentials = createFetchSpy(() =>
    createResponse(null, {
      status: 302,
      headers: { location: "http://user:pass@example.com/" },
    }),
  );
  const credentialsResult = await createTestCore({ fetch: credentials.fetch }).fetchContent({
    url: "https://example.com/start",
  });
  assert.match(credentialsResult.urls[0]?.error ?? "", /username or password are not supported/u);
});

test("times out slow fetches", async () => {
  const result = await createTestCore({ fetch: hangingFetch, timeoutMs: 10 }).fetchContent({
    url: "https://example.com/slow",
  });
  assert.equal(
    result.urls[0]?.error,
    "Fetch timed out after 10ms. Try again later or continue without this page.",
  );
});

test("times out hanging DNS lookups", async () => {
  let lookupCalls = 0;
  const hangingLookup: DnsLookup = () => {
    lookupCalls += 1;
    return new Promise(() => {});
  };
  const { fetch, calls } = createFetchSpy(() =>
    createResponse("unused", { contentType: "text/plain" }),
  );
  const result = await createTestCore({
    fetch,
    lookup: hangingLookup,
    timeoutMs: 10,
  }).fetchContent({
    url: "https://example.com/slow-dns",
  });
  assert.equal(lookupCalls, 1);
  assert.equal(calls.length, 0);
  assert.equal(
    result.urls[0]?.error,
    "Fetch timed out after 10ms. Try again later or continue without this page.",
  );
});

test("propagates caller aborts", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    createTestCore({ fetch: rejectWhenAbortedFetch, timeoutMs: 1_000 }).fetchContent(
      { url: "https://example.com/" },
      controller.signal,
    ),
  );
});

test("aborts hanging DNS lookups with the caller signal", async () => {
  const lookupStarted = createDeferred();
  const hangingLookup: DnsLookup = () => {
    lookupStarted.resolve();
    return new Promise(() => {});
  };
  const { fetch, calls } = createFetchSpy(() =>
    createResponse("unused", { contentType: "text/plain" }),
  );
  const controller = new AbortController();
  const pending = createTestCore({
    fetch,
    lookup: hangingLookup,
    timeoutMs: 1_000,
  }).fetchContent({ url: "https://example.com/abort-dns" }, controller.signal);
  await lookupStarted.promise;
  controller.abort();
  await assert.rejects(pending);
  assert.equal(calls.length, 0);
});

test("aborts during fetch", async () => {
  const fetchStarted = createDeferred();
  const fetch: WebFetchFn = (_input, init) => {
    fetchStarted.resolve();
    return new Promise((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
        once: true,
      });
    });
  };
  const controller = new AbortController();
  const pending = createTestCore({ fetch, timeoutMs: 1_000 }).fetchContent(
    { url: "https://example.com/slow-fetch" },
    controller.signal,
  );
  await fetchStarted.promise;
  controller.abort();
  await assert.rejects(pending);
});

test("aborts during body read", async () => {
  let canceled = false;
  const readStarted = createDeferred();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("partial"));
    },
    pull() {
      readStarted.resolve();
      return new Promise(() => {});
    },
    cancel() {
      canceled = true;
    },
  });
  const fetch: WebFetchFn = async () =>
    new Response(stream, { status: 200, headers: { "content-type": "text/plain" } });
  const controller = new AbortController();
  const pending = createTestCore({ fetch, timeoutMs: 1_000 }).fetchContent(
    { url: "https://example.com/stream", mode: "raw" },
    controller.signal,
  );
  await readStarted.promise;
  controller.abort();
  await assert.rejects(pending);
  assert.equal(canceled, true);
});

test("aborts responses that exceed the size limit", async () => {
  let canceled = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("0123456789"));
      controller.enqueue(encoder.encode("abcdefghij"));
    },
    cancel() {
      canceled = true;
    },
  });
  const fetch: WebFetchFn = async () =>
    new Response(stream, { status: 200, headers: { "content-type": "text/plain" } });
  const result = await createTestCore({ fetch, maxBytes: 5 }).fetchContent({
    url: "https://example.com/large",
    mode: "raw",
  });
  assert.equal(
    result.urls[0]?.error,
    "Response exceeds 5 bytes. Try a smaller page or continue without this page.",
  );
  assert.equal(canceled, true);
});

test("allows responses exactly at the size limit", async () => {
  const result = await createTestCore({ fetch: exactSizeFetch, maxBytes: 5 }).fetchContent({
    url: "https://example.com/exact",
    mode: "raw",
  });
  assert.equal(result.urls[0]?.content, "12345");
  assert.equal(result.urls[0]?.error, null);
});

test("extracts readable article text from HTML", async () => {
  const paragraph =
    "This is a paragraph with enough detail to be extracted as article text. ".repeat(8);
  const html = `<!doctype html><html><head><title>Test Article</title></head><body><nav>Navigation</nav><article><h1>Heading</h1><p>${paragraph}</p><p>${paragraph}</p></article><script>secretScript()</script><style>.hidden{display:none}</style></body></html>`;
  const fetch: WebFetchFn = async () =>
    createResponse(html, { contentType: "text/html; charset=utf-8" });
  const result = await createTestCore({ fetch }).fetchContent({
    url: "https://example.com/article",
  });
  const entry = result.urls[0];
  assert.equal(entry?.error, null);
  assert.equal(entry?.status, 200);
  assert.equal(entry?.title, "Test Article");
  assert.match(entry?.content ?? "", /This is a paragraph with enough detail/u);
  assert.match(entry?.content ?? "", /\n\n/u);
  assert.doesNotMatch(entry?.content ?? "", /<p>/u);
  assert.doesNotMatch(entry?.content ?? "", /secretScript/u);
  assert.doesNotMatch(entry?.content ?? "", /display:none/u);
});

test("falls back to stripped text when Readability finds no article", async () => {
  const html =
    "<html><head><title>Empty</title></head><body><script>secretScript()</script><style>.hidden{}</style></body></html>";
  const fetch: WebFetchFn = async () => createResponse(html, { contentType: "text/html" });
  const result = await createTestCore({ fetch }).fetchContent({
    url: "https://example.com/empty",
  });
  assert.equal(result.urls[0]?.title, "Empty");
  assert.equal(result.urls[0]?.content, "");
  assert.doesNotMatch(result.urls[0]?.content ?? "", /secretScript/u);
});

test("returns raw HTML and textual content as-is", async () => {
  const html = "<html><head><title>Raw Page</title></head><body><p>Hello</p></body></html>";
  const cases = [
    { contentType: "text/html; charset=utf-8", body: html, title: "Raw Page" },
    { contentType: "application/json", body: '{"ok":true}', title: "" },
    { contentType: "application/xml", body: "<root>value</root>", title: "" },
    { contentType: "text/plain; charset=utf-8", body: "plain text", title: "" },
  ];

  for (const testCase of cases) {
    const fetch: WebFetchFn = async () =>
      createResponse(testCase.body, { contentType: testCase.contentType });
    const result = await createTestCore({ fetch }).fetchContent({
      url: "https://example.com/data",
      mode: "raw",
    });
    assert.equal(result.urls[0]?.content, testCase.body, testCase.contentType);
    assert.equal(result.urls[0]?.title, testCase.title, testCase.contentType);
    assert.equal(result.urls[0]?.error, null, testCase.contentType);
  }
});

test("treats missing Content-Type as textual and extracts HTML in readable mode", async () => {
  const paragraph = "Missing content type paragraph with enough detail to be extracted. ".repeat(8);
  const html = `<!doctype html><html><head><title>Sniffed Page</title></head><body><article><p>${paragraph}</p></article></body></html>`;
  const htmlFetch: WebFetchFn = async () => new Response(html, { status: 200 });
  const htmlResult = await createTestCore({ fetch: htmlFetch }).fetchContent({
    url: "https://example.com/sniffed",
  });
  assert.equal(htmlResult.urls[0]?.title, "Sniffed Page");
  assert.match(htmlResult.urls[0]?.content ?? "", /Missing content type paragraph/u);
  assert.doesNotMatch(htmlResult.urls[0]?.content ?? "", /<html/u);

  const rawResult = await createTestCore({ fetch: htmlFetch }).fetchContent({
    url: "https://example.com/sniffed",
    mode: "raw",
  });
  assert.equal(rawResult.urls[0]?.content, html);
  assert.equal(rawResult.urls[0]?.title, "Sniffed Page");

  const textResult = await createTestCore({ fetch: plainTextFetch }).fetchContent({
    url: "https://example.com/plain",
  });
  assert.equal(textResult.urls[0]?.content, "plain body");
  assert.equal(textResult.urls[0]?.title, "");
  assert.equal(textResult.urls[0]?.error, null);

  const plainHtmlFetch: WebFetchFn = async () =>
    new Response(html, { status: 200, headers: { "content-type": "text/plain" } });
  const plainHtmlResult = await createTestCore({ fetch: plainHtmlFetch }).fetchContent({
    url: "https://example.com/plain-html",
  });
  assert.equal(plainHtmlResult.urls[0]?.title, "Sniffed Page");
  assert.match(plainHtmlResult.urls[0]?.content ?? "", /Missing content type paragraph/u);
  assert.doesNotMatch(plainHtmlResult.urls[0]?.content ?? "", /<html/u);
});

test("handles empty and 204 bodies", async () => {
  const noContent = await createTestCore({ fetch: noContentFetch }).fetchContent({
    url: "https://example.com/empty",
  });
  assert.equal(noContent.urls[0]?.status, 204);
  assert.equal(noContent.urls[0]?.content, "");
  assert.equal(noContent.urls[0]?.title, "");
  assert.equal(noContent.urls[0]?.error, null);

  const emptyHtml = await createTestCore({ fetch: emptyHtmlFetch }).fetchContent({
    url: "https://example.com/empty-html",
  });
  assert.equal(emptyHtml.urls[0]?.status, 200);
  assert.equal(emptyHtml.urls[0]?.content, "");
  assert.equal(emptyHtml.urls[0]?.error, null);
});

test("rejects binary content types", async () => {
  for (const contentType of [
    "image/png",
    "application/pdf",
    "video/mp4",
    "application/octet-stream",
  ]) {
    const fetch: WebFetchFn = async () =>
      createResponse(new Uint8Array([1, 2, 3]), { contentType });
    const result = await createTestCore({ fetch }).fetchContent({
      url: "https://example.com/file",
    });
    assert.equal(
      result.urls[0]?.error,
      `Unsupported content type: ${contentType}. Only text, HTML, JSON, and XML responses are supported.`,
    );
    assert.equal(result.urls[0]?.status, 200);
  }
});

test("reports non-2xx statuses as per-URL errors with recovery hints", async () => {
  const cases = [
    { status: 403, pattern: /HTTP 403: access was denied/u },
    { status: 404, pattern: /HTTP 404: the page was not found/u },
    { status: 500, pattern: /HTTP 500: the server failed/u },
  ];
  for (const testCase of cases) {
    const fetch: WebFetchFn = async () =>
      createResponse("missing", { status: testCase.status, contentType: "text/plain" });
    const result = await createTestCore({ fetch }).fetchContent({
      url: "https://example.com/missing",
    });
    assert.equal(result.urls[0]?.status, testCase.status);
    assert.equal(result.urls[0]?.content, "");
    assert.match(result.urls[0]?.error ?? "", testCase.pattern);
  }
});

test("keeps per-URL failures isolated", async () => {
  const result = await createTestCore({
    fetch: perUrlFetch,
    lookup: PER_HOST_LOOKUP,
  }).fetchContent({
    urls: [
      "https://public.example/ok",
      "https://private.example/secret",
      "https://public.example/ok2",
    ],
    mode: "raw",
  });
  assert.equal(result.urls.length, 3);
  assert.equal(result.urls[0]?.error, null);
  assert.equal(result.urls[0]?.content, "body for https://public.example/ok");
  assert.match(
    result.urls[1]?.error ?? "",
    /Blocked private address: private\.example resolves to 10\.0\.0\.2/u,
  );
  assert.equal(result.urls[1]?.content, "");
  assert.equal(result.urls[2]?.error, null);
  assert.equal(result.urls[2]?.content, "body for https://public.example/ok2");
});

test("rewrites X status URLs through fxtwitter and keeps the original URL", async () => {
  const { fetch, calls } = createFetchSpy(() =>
    createResponse(JSON.stringify({ code: 200, text: "tweet body" }), {
      contentType: "application/json",
    }),
  );
  const core = createTestCore({ fetch });
  const original = "https://x.com/i/web/status/1234567890123456789";
  const result = await core.fetchContent({ url: original, mode: "raw" });
  assert.deepEqual(
    calls.map((call) => call.url),
    ["https://api.fxtwitter.com/2/status/1234567890123456789"],
  );
  assert.equal(result.urls[0]?.url, original);
  assert.equal(result.urls[0]?.content, JSON.stringify({ code: 200, text: "tweet body" }));
  assert.equal(result.urls[0]?.error, null);

  const batch = await core.fetchContent({
    urls: ["https://twitter.com/example/status/9876543210", "https://example.com/docs"],
    mode: "raw",
  });
  assert.deepEqual(
    calls
      .slice(1)
      .map((call) => call.url)
      .toSorted(),
    ["https://api.fxtwitter.com/2/status/9876543210", "https://example.com/docs"].toSorted(),
  );
  assert.deepEqual(
    batch.urls.map((entry) => entry.url),
    ["https://twitter.com/example/status/9876543210", "https://example.com/docs"],
  );
});

test("decodes response text using the Content-Type charset", async () => {
  const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
  const fetch: WebFetchFn = async () =>
    new Response(bytes, {
      status: 200,
      headers: { "content-type": "text/plain; charset=iso-8859-1" },
    });
  const result = await createTestCore({ fetch }).fetchContent({
    url: "https://example.com/cafe",
    mode: "raw",
  });
  assert.equal(result.urls[0]?.content, "café");

  const fallback = await createTestCore({ fetch: invalidCharsetFetch }).fetchContent({
    url: "https://example.com/hello",
    mode: "raw",
  });
  assert.equal(fallback.urls[0]?.content, "hello");
});

test("pinned lookup honors the requested address family", async () => {
  const lookup = createPinnedLookup([
    { address: "93.184.216.34", family: 4 },
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ]);
  assert.deepEqual((await callLookup(lookup, { all: true, family: 4 })).address, [
    { address: "93.184.216.34", family: 4 },
  ]);
  assert.deepEqual((await callLookup(lookup, { all: true, family: 6 })).address, [
    { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
  ]);
  const v6 = await callLookup(lookup, { family: 6 });
  assert.equal(v6.address, "2606:2800:220:1:248:1893:25c8:1946");
  assert.equal(v6.family, 6);
});

test("decompresses gzip, deflate, and br responses", async () => {
  const body = "decompressed body text";
  const cases = [
    { encoding: "gzip", data: gzipSync(Buffer.from(body)) },
    { encoding: "deflate", data: deflateSync(Buffer.from(body)) },
    { encoding: "br", data: brotliCompressSync(Buffer.from(body)) },
  ];
  for (const testCase of cases) {
    const fetch: WebFetchFn = async () =>
      new Response(new Uint8Array(testCase.data), {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "content-encoding": testCase.encoding,
        },
      });
    const result = await createTestCore({ fetch }).fetchContent({
      url: "https://example.com/compressed",
      mode: "raw",
    });
    assert.equal(result.urls[0]?.content, body, testCase.encoding);
    assert.equal(result.urls[0]?.error, null, testCase.encoding);
  }
});

test("rejects unsupported content encodings", async () => {
  const result = await createTestCore({ fetch: unsupportedEncodingFetch }).fetchContent({
    url: "https://example.com/encoded",
    mode: "raw",
  });
  assert.equal(
    result.urls[0]?.error,
    "Unsupported content encoding: compress. Only identity, gzip, deflate, and br are supported.",
  );
});

test("enforces maxBytes on decompressed output", async () => {
  const result = await createTestCore({ fetch: gzipBombFetch, maxBytes: 100 }).fetchContent({
    url: "https://example.com/bomb",
    mode: "raw",
  });
  assert.equal(
    result.urls[0]?.error,
    "Response exceeds 100 bytes after decompression. Try a smaller page or continue without this page.",
  );
});

test("fetches redirects and 204 responses through the production node:http path", async () => {
  await withServer(
    (request, response) => {
      if (request.url === "/start") {
        response.writeHead(302, { location: "/final" });
        response.end();
        return;
      }
      if (request.url === "/final") {
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        response.end("final body");
        return;
      }
      if (request.url === "/empty") {
        response.writeHead(204);
        response.end();
        return;
      }
      response.writeHead(404);
      response.end();
    },
    async (baseUrl) => {
      const core = createWebFetchCore({ validateAddress: () => false });
      const redirect = await core.fetchContent({ url: `${baseUrl}/start`, mode: "raw" });
      assert.equal(redirect.urls[0]?.content, "final body");
      assert.equal(redirect.urls[0]?.status, 200);
      assert.equal(redirect.urls[0]?.error, null);

      const empty = await core.fetchContent({ url: `${baseUrl}/empty`, mode: "raw" });
      assert.equal(empty.urls[0]?.status, 204);
      assert.equal(empty.urls[0]?.content, "");
      assert.equal(empty.urls[0]?.error, null);
    },
  );
});

test("aborts a hanging response through the production node:http path", async () => {
  const requestReceived = createDeferred();
  await withServer(
    (request, response) => {
      if (request.url !== "/hang") return;
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("partial");
      requestReceived.resolve();
    },
    async (baseUrl) => {
      const controller = new AbortController();
      const pending = createWebFetchCore({ validateAddress: () => false }).fetchContent(
        { url: `${baseUrl}/hang`, mode: "raw" },
        controller.signal,
      );
      await withTimeout(requestReceived.promise, 1_000);
      controller.abort();
      await assert.rejects(pending);
    },
  );
});

test("enforces maxBytes and cancels the response through the production node:http path", async () => {
  const responseClosed = createDeferred();
  await withServer(
    (request, response) => {
      if (request.url !== "/large") return;
      response.writeHead(200, { "content-type": "text/plain" });
      response.write("a".repeat(5_000));
      response.on("close", () => responseClosed.resolve());
    },
    async (baseUrl) => {
      const result = await createWebFetchCore({
        validateAddress: () => false,
        maxBytes: 100,
      }).fetchContent({ url: `${baseUrl}/large`, mode: "raw" });
      assert.equal(
        result.urls[0]?.error,
        "Response exceeds 100 bytes. Try a smaller page or continue without this page.",
      );
      await withTimeout(responseClosed.promise, 1_000);
    },
  );
});

test("cancels a non-2xx response body through the production node:http path", async () => {
  const responseClosed = createDeferred();
  await withServer(
    (request, response) => {
      if (request.url !== "/missing") return;
      response.writeHead(404, { "content-type": "text/plain" });
      response.on("close", () => responseClosed.resolve());
      response.end("not found body ".repeat(100));
    },
    async (baseUrl) => {
      const result = await createWebFetchCore({ validateAddress: () => false }).fetchContent({
        url: `${baseUrl}/missing`,
        mode: "raw",
      });
      assert.match(result.urls[0]?.error ?? "", /^HTTP 404:/u);
      await withTimeout(responseClosed.promise, 1_000);
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 10);
      });
    },
  );
});

test("decompresses gzip responses through the production node:http path", async () => {
  let acceptEncoding: string | string[] | undefined;
  await withServer(
    (request, response) => {
      if (request.url !== "/gzip") return;
      acceptEncoding = request.headers["accept-encoding"];
      const body = gzipSync(Buffer.from("compressed body text", "utf8"));
      response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "content-encoding": "gzip",
        "content-length": String(body.byteLength),
      });
      response.end(body);
    },
    async (baseUrl) => {
      const result = await createWebFetchCore({ validateAddress: () => false }).fetchContent({
        url: `${baseUrl}/gzip`,
        mode: "raw",
      });
      assert.equal(result.urls[0]?.content, "compressed body text");
      assert.equal(result.urls[0]?.error, null);
      assert.equal(acceptEncoding, "identity");
    },
  );
});

test("streams a multi-chunk response through the production node:http path", async () => {
  const chunks = Array.from({ length: 16 }, (_, index) => `chunk-${index} `.repeat(100));
  await withServer(
    (request, response) => {
      if (request.url !== "/stream") return;
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      let index = 0;
      const writeNext = () => {
        if (index >= chunks.length) {
          response.end();
          return;
        }
        const chunk = chunks[index];
        index += 1;
        if (response.write(chunk)) writeNext();
        else response.once("drain", writeNext);
      };
      writeNext();
    },
    async (baseUrl) => {
      const result = await createWebFetchCore({
        validateAddress: () => false,
        maxBytes: 1_000_000,
      }).fetchContent({ url: `${baseUrl}/stream`, mode: "raw" });
      assert.equal(result.urls[0]?.content, chunks.join(""));
      assert.equal(result.urls[0]?.error, null);
    },
  );
});
