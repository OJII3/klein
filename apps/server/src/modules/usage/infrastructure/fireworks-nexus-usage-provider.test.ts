import assert from "node:assert/strict";
import test from "node:test";

import { FireworksNexusUsageProvider } from "./fireworks-nexus-usage-provider";

const VERIFY_URL = "https://api.fireworks.ai/verifyApiKey";
const USAGE_URL = "https://api.fireworks.ai/v1/accounts/acct-123/usageSavings:query";

interface CapturedUsageRequest {
  readonly url: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

function verifyResponse(): Response {
  return Response.json({}, { headers: { "x-fireworks-account-id": "accounts/acct-123" } });
}

function usageResponse(units: string, nanos: number): Response {
  return Response.json({
    total: {
      actualTotalCost: {
        currencyCode: "USD",
        units,
        nanos,
      },
    },
  });
}

test("resolves the account and maps the monthly Fireworks usage", async () => {
  const originalFetch = globalThis.fetch;
  let verifyRequests = 0;
  const usageRequests: CapturedUsageRequest[] = [];

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) {
      verifyRequests += 1;
      return verifyResponse();
    }

    usageRequests.push({
      url: request.url,
      authorization: request.headers.get("authorization"),
      body: await request.json(),
    });
    return usageResponse("12", 500_000_000);
  };

  try {
    const provider = new FireworksNexusUsageProvider(
      "secret-key",
      40,
      () => new Date("2026-09-14T14:00:00.000Z"),
    );

    assert.deepEqual(await provider.getMonthlyUsageLimit(), {
      resetsAt: new Date(Date.UTC(2026, 9)),
      status: "ok",
      usedPercentage: (12.5 / 40) * 100,
    });
    assert.deepEqual(await provider.getMonthlyUsageLimit(), {
      resetsAt: new Date(Date.UTC(2026, 9)),
      status: "ok",
      usedPercentage: (12.5 / 40) * 100,
    });

    assert.equal(verifyRequests, 1);
    assert.equal(usageRequests.length, 2);
    assert.deepEqual(usageRequests[0], {
      url: USAGE_URL,
      authorization: "Bearer secret-key",
      body: {
        startDate: { year: 2026, month: 9, day: 1 },
        endDate: { year: 2026, month: 10, day: 1 },
        groupBy: ["MODEL"],
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retries the usage query with SELF scope when ACCOUNT scope is forbidden", async () => {
  const originalFetch = globalThis.fetch;
  const usageBodies: unknown[] = [];

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) return verifyResponse();

    usageBodies.push(await request.json());
    return usageBodies.length === 1
      ? Response.json({ error: "forbidden" }, { status: 403 })
      : usageResponse("4", 0);
  };

  try {
    const provider = new FireworksNexusUsageProvider(
      "secret-key",
      40,
      () => new Date("2026-09-14T14:00:00.000Z"),
    );

    assert.deepEqual(await provider.getMonthlyUsageLimit(), {
      resetsAt: new Date(Date.UTC(2026, 9)),
      status: "ok",
      usedPercentage: 10,
    });
    assert.deepEqual(usageBodies, [
      {
        startDate: { year: 2026, month: 9, day: 1 },
        endDate: { year: 2026, month: 10, day: 1 },
        groupBy: ["MODEL"],
      },
      {
        startDate: { year: 2026, month: 9, day: 1 },
        endDate: { year: 2026, month: 10, day: 1 },
        groupBy: ["MODEL"],
        scope: "SELF",
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects an invalid Fireworks usage response", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) return verifyResponse();

    return Response.json({
      total: {
        actualTotalCost: {
          currencyCode: "USD",
          units: 12,
          nanos: 0,
        },
      },
    });
  };

  try {
    const provider = new FireworksNexusUsageProvider("secret-key", 40);
    await assert.rejects(provider.getMonthlyUsageLimit(), /Fireworks usage response is invalid/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects a non-403 HTTP failure without retrying with SELF scope", async () => {
  const originalFetch = globalThis.fetch;
  let usageRequests = 0;

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) return verifyResponse();

    usageRequests += 1;
    return Response.json({ error: "server error" }, { status: 500 });
  };

  try {
    const provider = new FireworksNexusUsageProvider("secret-key", 40);
    await assert.rejects(
      provider.getMonthlyUsageLimit(),
      /Fireworks usage request failed with HTTP 500/,
    );
    assert.equal(usageRequests, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects after the SELF fallback is also forbidden", async () => {
  const originalFetch = globalThis.fetch;
  let usageRequests = 0;

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) return verifyResponse();

    usageRequests += 1;
    return Response.json({ error: "forbidden" }, { status: 403 });
  };

  try {
    const provider = new FireworksNexusUsageProvider("secret-key", 40);
    await assert.rejects(
      provider.getMonthlyUsageLimit(),
      /Fireworks usage request failed with HTTP 403/,
    );
    assert.equal(usageRequests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects a verification response without an account id", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({});

  try {
    const provider = new FireworksNexusUsageProvider("secret-key", 40);
    await assert.rejects(
      provider.getMonthlyUsageLimit(),
      /Fireworks API key verification did not return an account id/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resets the Fireworks usage period at the next UTC month across a year boundary", async () => {
  const originalFetch = globalThis.fetch;
  let requestedBody: unknown;

  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (request.url === VERIFY_URL) return verifyResponse();

    requestedBody = await request.json();
    return usageResponse("0", 0);
  };

  try {
    const provider = new FireworksNexusUsageProvider(
      "secret-key",
      40,
      () => new Date("2026-12-31T23:59:59.000Z"),
    );

    assert.deepEqual(await provider.getMonthlyUsageLimit(), {
      resetsAt: new Date(Date.UTC(2027, 0)),
      status: "ok",
      usedPercentage: 0,
    });
    assert.deepEqual(requestedBody, {
      startDate: { year: 2026, month: 12, day: 1 },
      endDate: { year: 2027, month: 1, day: 1 },
      groupBy: ["MODEL"],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
