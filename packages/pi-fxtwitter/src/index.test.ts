import assert from "node:assert/strict";
import test from "node:test";

import type {
  ExtensionAPI,
  ToolCallEvent,
  ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";

import createFxtwitterFetchExtensionDefault, {
  createFxtwitterFetchExtension,
  rewriteFxtwitterFetchInput,
  toFxTwitterApiUrl,
  type FxtwitterFetchOptions,
} from "./index";

type ToolCallHandler = (
  event: ToolCallEvent,
) => ToolCallEventResult | void | Promise<ToolCallEventResult | void>;

interface ExtensionHarness {
  readonly pi: ExtensionAPI;
  readonly invokeToolCall: (event: ToolCallEvent) => Promise<void>;
}

// Why: The extension under test only registers a tool_call handler, so the stub implements on().
function isExtensionApi(value: unknown): value is ExtensionAPI {
  return typeof value === "object" && value !== null && "on" in value;
}

function createExtensionHarness(): ExtensionHarness {
  let toolCallHandler: ToolCallHandler | undefined;

  const candidate = {
    on(event: string, handler: ToolCallHandler) {
      if (event === "tool_call") {
        toolCallHandler = handler;
      }
      return () => {};
    },
  };
  if (!isExtensionApi(candidate)) {
    throw new TypeError("Extension API stub must implement on()");
  }

  return {
    pi: candidate,
    async invokeToolCall(event) {
      if (toolCallHandler === undefined) {
        throw new Error("tool_call handler was not registered");
      }
      await toolCallHandler(event);
    },
  };
}

async function registerExtension(options?: FxtwitterFetchOptions): Promise<ExtensionHarness> {
  const harness = createExtensionHarness();
  await createFxtwitterFetchExtension(options)(harness.pi);
  return harness;
}

function createToolCallEvent(toolName: string, input: Record<string, unknown>): ToolCallEvent {
  return { type: "tool_call", toolCallId: "call-1", toolName, input };
}

test("rewrites X and Twitter status URLs to the FxTwitter API", () => {
  assert.equal(
    toFxTwitterApiUrl("https://x.com/example/status/1234567890123456789"),
    "https://api.fxtwitter.com/2/status/1234567890123456789",
  );
  assert.equal(
    toFxTwitterApiUrl("https://mobile.twitter.com/example/status/123/photo/2"),
    "https://api.fxtwitter.com/2/status/123",
  );
});

test("does not rewrite unrelated URLs", () => {
  assert.equal(toFxTwitterApiUrl("https://x.com/example"), undefined);
  assert.equal(toFxTwitterApiUrl("https://example.com/status/123"), undefined);
  assert.equal(toFxTwitterApiUrl("https://not-x.com/example/status/123"), undefined);
});

test("rewrites single and multiple fetch_content URLs", () => {
  const input: Record<string, unknown> = {
    url: "https://twitter.com/example/status/1234567890",
    urls: ["https://x.com/example/status/9876543210", "https://example.com/docs"],
  };

  rewriteFxtwitterFetchInput(input);

  assert.deepEqual(input, {
    url: "https://api.fxtwitter.com/2/status/1234567890",
    urls: ["https://api.fxtwitter.com/2/status/9876543210", "https://example.com/docs"],
  });
});

test("leaves malformed and non-string values untouched", () => {
  assert.equal(toFxTwitterApiUrl("not a url"), undefined);
  assert.equal(toFxTwitterApiUrl("https://"), undefined);
  assert.equal(toFxTwitterApiUrl("https://x.com/example/status/not-a-number"), undefined);

  const nested = { href: "https://x.com/example/status/123" };
  const input: Record<string, unknown> = {
    url: 42,
    urls: ["not a url", 42, null, nested],
  };

  rewriteFxtwitterFetchInput(input);

  assert.deepEqual(input, {
    url: 42,
    urls: ["not a url", 42, null, nested],
  });
});

test("mutates input in place and preserves other keys", () => {
  const input: Record<string, unknown> = {
    url: "https://x.com/example/status/1234567890",
    format: "markdown",
    metadata: { title: "keep me" },
  };
  const reference = input;

  rewriteFxtwitterFetchInput(input);

  assert.equal(input, reference);
  assert.deepEqual(input, {
    url: "https://api.fxtwitter.com/2/status/1234567890",
    format: "markdown",
    metadata: { title: "keep me" },
  });
});

test("default-exports the extension factory", () => {
  assert.equal(createFxtwitterFetchExtensionDefault, createFxtwitterFetchExtension);
});

test("rewrites fetch_content input by default", async () => {
  const harness = await registerExtension();
  const input: Record<string, unknown> = {
    url: "https://x.com/example/status/1234567890",
    urls: ["https://twitter.com/example/status/1234567890", "https://example.com/docs"],
  };

  await harness.invokeToolCall(createToolCallEvent("fetch_content", input));

  assert.deepEqual(input, {
    url: "https://api.fxtwitter.com/2/status/1234567890",
    urls: ["https://api.fxtwitter.com/2/status/1234567890", "https://example.com/docs"],
  });
});

test("does not rewrite input for other tools", async () => {
  const harness = await registerExtension();
  const input: Record<string, unknown> = {
    url: "https://x.com/example/status/1234567890",
  };

  await harness.invokeToolCall(createToolCallEvent("read", input));

  assert.deepEqual(input, { url: "https://x.com/example/status/1234567890" });
});

test("rewrites only the configured tool name", async () => {
  const harness = await registerExtension({ toolName: "custom_fetch" });

  const customInput: Record<string, unknown> = {
    url: "https://x.com/example/status/1234567890",
  };
  await harness.invokeToolCall(createToolCallEvent("custom_fetch", customInput));
  assert.equal(customInput.url, "https://api.fxtwitter.com/2/status/1234567890");

  const defaultInput: Record<string, unknown> = {
    url: "https://x.com/example/status/1234567890",
  };
  await harness.invokeToolCall(createToolCallEvent("fetch_content", defaultInput));
  assert.equal(defaultInput.url, "https://x.com/example/status/1234567890");
});
