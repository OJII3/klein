import assert from "node:assert/strict";
import test from "node:test";

import { OpenKodoUsageProvider } from "./openkodo-usage-provider";

function createUsageResponse(overrides: Record<string, unknown> = {}): Response {
  return Response.json({
    api_version: 1,
    plan: "Pro",
    plan_code: "pro",
    credits_remaining_micros: 201_731_189,
    credits_included_micros: 250_000_000,
    plan_used_pct: 19.3,
    window_5h_used_pct: 94.4,
    window_7d_used_pct: 38.6,
    resets_5h_at: "2026-11-30T16:11:44Z",
    resets_7d_at: "2026-12-07T10:02:22Z",
    period_end: "2026-12-30T10:02:22Z",
    ...overrides,
  });
}

test("fetches and maps the monthly OpenKodo usage", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl: string | undefined;
  let requestedAuthorization: string | null | undefined;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requestedUrl = request.url;
    requestedAuthorization = request.headers.get("authorization");
    return createUsageResponse();
  };

  try {
    const usage = await new OpenKodoUsageProvider("ok_live_secret").getMonthlyUsageLimit();

    assert.equal(requestedUrl, "https://api.openkodo.ai/api/plugin/usage");
    assert.equal(requestedAuthorization, "Bearer ok_live_secret");
    assert.deepEqual(usage, {
      resetsAt: new Date("2026-12-30T10:02:22Z"),
      status: "ok",
      usedPercentage: 19.3,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reports rate-limited when a window is exhausted", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => createUsageResponse({ window_5h_used_pct: 100 });

  try {
    const usage = await new OpenKodoUsageProvider("ok_live_secret").getMonthlyUsageLimit();

    assert.equal(usage.status, "rate-limited");
    assert.equal(usage.usedPercentage, 19.3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects an invalid OpenKodo usage response", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => createUsageResponse({ plan_used_pct: "bad" });

  try {
    await assert.rejects(
      new OpenKodoUsageProvider("ok_live_secret").getMonthlyUsageLimit(),
      /OpenKodo usage response is invalid/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects an invalid OpenKodo reset timestamp", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => createUsageResponse({ period_end: "not-a-date" });

  try {
    await assert.rejects(
      new OpenKodoUsageProvider("ok_live_secret").getMonthlyUsageLimit(),
      /invalid reset timestamp/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
