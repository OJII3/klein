import assert from "node:assert/strict";
import test from "node:test";

import { NominatimGeocoder } from "./nominatim-geocoder";
import { MAP_PROVIDER_USER_AGENT } from "./provider-user-agent";

function fetchInputUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

const RESULT = [
  {
    lat: "35.681236",
    lon: "139.767125",
    name: "浜松町駅",
    display_name: "浜松町駅, 港区, 東京都, 日本",
  },
];

test("geocodes with the expected query parameters and caches results", async () => {
  const requests: { url: URL; userAgent: string | null }[] = [];
  const geocoder = new NominatimGeocoder({
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({ url: new URL(fetchInputUrl(input)), userAgent: headers.get("user-agent") });
      return Response.json(RESULT);
    },
  });

  const first = await geocoder.search("浜松町駅");
  const second = await geocoder.search(" 浜松町駅 ");

  assert.deepEqual(first, [
    {
      name: "浜松町駅",
      address: "浜松町駅, 港区, 東京都, 日本",
      point: { latitude: 35.681236, longitude: 139.767125 },
    },
  ]);
  assert.deepEqual(second, first);
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.ok(request);
  assert.equal(
    request.url.origin + request.url.pathname,
    "https://nominatim.openstreetmap.org/search",
  );
  assert.equal(request.url.searchParams.get("q"), "浜松町駅");
  assert.equal(request.url.searchParams.get("format"), "jsonv2");
  assert.equal(request.url.searchParams.get("limit"), "1");
  assert.equal(request.url.searchParams.get("addressdetails"), "1");
  assert.equal(request.url.searchParams.get("accept-language"), "ja");
  assert.equal(request.userAgent, MAP_PROVIDER_USER_AGENT);
});

test("throttles sequential queries to one per second", async () => {
  let now = 1_000;
  const sleeps: number[] = [];
  let requests = 0;
  const geocoder = new NominatimGeocoder({
    now: () => now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      now += milliseconds;
    },
    fetch: async () => {
      requests += 1;
      return Response.json(RESULT);
    },
  });

  await geocoder.search("one");
  await geocoder.search("two");

  assert.equal(requests, 2);
  assert.deepEqual(sleeps, [1_000]);
});

test("reports provider failures and invalid payloads clearly", async () => {
  const failing = new NominatimGeocoder({
    fetch: async () => new Response("rate limited", { status: 503 }),
  });
  await assert.rejects(() => failing.search("Tokyo"), /HTTP 503.*retry/iu);

  const invalid = new NominatimGeocoder({
    fetch: async () => Response.json([{ lat: "200", lon: "139", name: "x", display_name: "x" }]),
  });
  await assert.rejects(() => invalid.search("Tokyo"), /invalid lat.*retry/iu);
});

test("times out stalled requests and lets later queued searches proceed", async () => {
  const signals: Array<AbortSignal | undefined> = [];
  let requests = 0;
  const geocoder = new NominatimGeocoder({
    minIntervalMs: 0,
    timeoutMs: 20,
    fetch: async (_input, init) => {
      requests += 1;
      signals.push(init?.signal ?? undefined);
      if (requests === 1) {
        return await new Promise<Response>(() => {});
      }
      return Response.json(RESULT);
    },
  });

  const results = await Promise.allSettled([geocoder.search("Tokyo"), geocoder.search("Osaka")]);

  assert.equal(signals.length, 2);
  assert.ok(signals[0] instanceof AbortSignal);
  const [first, second] = results;
  assert.equal(first?.status, "rejected");
  if (first?.status === "rejected") {
    const reason: unknown = first.reason;
    assert.ok(reason instanceof Error);
    assert.match(reason.message, /timed out.*retry/iu);
  }
  assert.equal(second?.status, "fulfilled");
});
