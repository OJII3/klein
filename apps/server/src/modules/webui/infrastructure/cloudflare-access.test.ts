import assert from "node:assert/strict";
import test from "node:test";

import { createStubWebUiDependencies } from "@klein/webui-api/testing";

import {
  createWebUiAuthorizer,
  fetchCloudflareAccessKeys,
  isLoopbackHost,
  type CloudflareAccessKey,
  type WebUiAuthorizerOptions,
} from "./cloudflare-access";
import { startWebUi } from "./elysia-webui-app";

const teamDomain = "klein.cloudflareaccess.com";
const audience = "aud-tag-123";
const now = Date.parse("2026-12-01T00:00:00.000Z");

interface TestSigningKey {
  readonly privateKey: CryptoKey;
  readonly key: CloudflareAccessKey;
}

async function createSigningKey(kid = "key-1"): Promise<TestSigningKey> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    key: { kid, kty: "RSA", n: publicJwk.n ?? "", e: publicJwk.e ?? "", alg: "RS256" },
  };
}

const encodeJwtPart = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

const failingFetch: typeof fetch = async () => {
  throw new Error("network down");
};

const errorFetch: typeof fetch = async () => new Response("unavailable", { status: 503 });

async function signToken(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  options: { readonly kid?: string; readonly alg?: string } = {},
): Promise<string> {
  const header = { alg: options.alg ?? "RS256", kid: options.kid ?? "key-1", typ: "JWT" };
  const encodedHeader = encodeJwtPart(header);
  const encodedPayload = encodeJwtPart(payload);
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
  );
  return `${encodedHeader}.${encodedPayload}.${Buffer.from(signature).toString("base64url")}`;
}

function accessPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const issuedAt = Math.floor(now / 1_000);
  return {
    iss: `https://${teamDomain}`,
    aud: [audience],
    email: "owner@example.com",
    iat: issuedAt,
    exp: issuedAt + 300,
    ...overrides,
  };
}

function createAccessAuthorizer(
  signingKey: TestSigningKey,
  options: Partial<WebUiAuthorizerOptions> = {},
) {
  return createWebUiAuthorizer({
    cloudflareAccess: true,
    ownerEmail: "owner@example.com",
    teamDomain,
    audience,
    loadAccessKeys: async () => [signingKey.key],
    now: () => now,
    ...options,
  });
}

function requestWithToken(url: string, token: string, extraHeaders: Record<string, string> = {}) {
  return new Request(url, {
    headers: { "cf-access-jwt-assertion": token, ...extraHeaders },
  });
}

test("treats loopback requests as the local owner", async () => {
  const authorize = createWebUiAuthorizer({ cloudflareAccess: false });

  assert.equal(await authorize(new Request("http://127.0.0.1:4310/api/health")), true);
  assert.equal(await authorize(new Request("http://[::1]:4310/api/health")), true);
  assert.equal(await authorize(new Request("http://localhost:4310/api/health")), true);
  assert.equal(await authorize(new Request("https://klein.example.com/api/health")), false);
  assert.equal(
    await authorize(
      new Request("https://klein.example.com/api/health", {
        headers: { "cf-access-authenticated-user-email": "owner@example.com" },
      }),
    ),
    false,
  );
});

test("allows Cloudflare Access only for a verified owner JWT", async () => {
  const signingKey = await createSigningKey();
  const authorize = createAccessAuthorizer(signingKey);
  const publicUrl = "https://klein.example.com/api/health";
  const validToken = await signToken(signingKey.privateKey, accessPayload());

  assert.equal(await authorize(requestWithToken(publicUrl, validToken)), true);
  assert.equal(
    await authorize(
      new Request(publicUrl, {
        headers: { "cf-access-authenticated-user-email": "owner@example.com" },
      }),
    ),
    false,
  );
  assert.equal(
    await authorize(
      requestWithToken(
        publicUrl,
        await signToken(signingKey.privateKey, accessPayload({ email: "other@example.com" })),
      ),
    ),
    false,
  );
  assert.equal(
    await authorize(
      requestWithToken(
        publicUrl,
        await signToken(signingKey.privateKey, accessPayload({ aud: ["other-audience"] })),
      ),
    ),
    false,
  );
  assert.equal(
    await authorize(
      requestWithToken(
        publicUrl,
        await signToken(signingKey.privateKey, accessPayload({ iss: "https://evil.example" })),
      ),
    ),
    false,
  );
  assert.equal(
    await authorize(
      requestWithToken(
        publicUrl,
        await signToken(
          signingKey.privateKey,
          accessPayload({ exp: Math.floor(now / 1_000) - 120 }),
        ),
      ),
    ),
    false,
  );
  const tampered = `${validToken.slice(0, -4)}AAAA`;
  assert.equal(await authorize(requestWithToken(publicUrl, tampered)), false);

  const otherKey = await createSigningKey();
  assert.equal(
    await authorize(
      requestWithToken(
        publicUrl,
        await signToken(otherKey.privateKey, accessPayload(), { kid: "key-1" }),
      ),
    ),
    false,
  );

  assert.equal(await authorize(new Request("http://127.0.0.1:4310/api/health")), true);
  assert.equal(
    await authorize(
      new Request("http://127.0.0.1:4310/api/health", {
        headers: { "cf-connecting-ip": "203.0.113.10" },
      }),
    ),
    false,
  );
  assert.equal(
    await authorize(
      requestWithToken("http://127.0.0.1:4310/api/health", validToken, {
        "cf-connecting-ip": "203.0.113.10",
      }),
    ),
    true,
  );
});

test("denies public requests when Cloudflare Access is not fully configured", async () => {
  const signingKey = await createSigningKey();
  const validToken = await signToken(signingKey.privateKey, accessPayload());
  const publicUrl = "https://klein.example.com/api/health";

  const withoutEmail = createWebUiAuthorizer({
    cloudflareAccess: true,
    teamDomain,
    audience,
    loadAccessKeys: async () => [signingKey.key],
    now: () => now,
  });
  assert.equal(await withoutEmail(requestWithToken(publicUrl, validToken)), false);

  const withoutAudience = createAccessAuthorizer(signingKey, { audience: undefined });
  assert.equal(await withoutAudience(requestWithToken(publicUrl, validToken)), false);

  const withoutTeamDomain = createAccessAuthorizer(signingKey, { teamDomain: undefined });
  assert.equal(await withoutTeamDomain(requestWithToken(publicUrl, validToken)), false);

  const accessDisabled = createAccessAuthorizer(signingKey, { cloudflareAccess: false });
  assert.equal(await accessDisabled(requestWithToken(publicUrl, validToken)), false);
});

test("refreshes certificates when an unknown key id appears", async () => {
  const firstKey = await createSigningKey("key-1");
  const secondKey = await createSigningKey("key-2");
  let loads = 0;
  const authorize = createAccessAuthorizer(firstKey, {
    loadAccessKeys: async () => {
      loads += 1;
      return loads === 1 ? [firstKey.key] : [secondKey.key];
    },
  });

  assert.equal(
    await authorize(
      requestWithToken(
        "https://klein.example.com/api/health",
        await signToken(secondKey.privateKey, accessPayload(), { kid: "key-2" }),
      ),
    ),
    true,
  );
  assert.equal(loads, 2);
});

test("fails closed when the certificate fetch fails", async () => {
  const signingKey = await createSigningKey();
  const token = await signToken(signingKey.privateKey, accessPayload());
  const authorize = createAccessAuthorizer(signingKey, {
    loadAccessKeys: (domain) => fetchCloudflareAccessKeys(domain, { fetch: failingFetch }),
  });

  assert.equal(
    await authorize(requestWithToken("https://klein.example.com/api/health", token)),
    false,
  );
});

test("fails closed when the certificate fetch returns an error status", async () => {
  const signingKey = await createSigningKey();
  const token = await signToken(signingKey.privateKey, accessPayload());
  const authorize = createAccessAuthorizer(signingKey, {
    loadAccessKeys: (domain) => fetchCloudflareAccessKeys(domain, { fetch: errorFetch }),
  });

  assert.equal(
    await authorize(requestWithToken("https://klein.example.com/api/health", token)),
    false,
  );
});

test("aborts a stalled certificate fetch and fails closed", async () => {
  const signingKey = await createSigningKey();
  const token = await signToken(signingKey.privateKey, accessPayload());
  const signals: Array<AbortSignal | undefined> = [];
  const stalledFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal ?? undefined;
      signals.push(signal);
      signal?.addEventListener("abort", () => {
        reject(signal.reason ?? new Error("aborted"));
      });
    });
  const authorize = createAccessAuthorizer(signingKey, {
    loadAccessKeys: (domain) =>
      fetchCloudflareAccessKeys(domain, { fetch: stalledFetch, timeoutMs: 20 }),
  });

  assert.equal(
    await authorize(requestWithToken("https://klein.example.com/api/health", token)),
    false,
  );
  assert.ok(signals[0] instanceof AbortSignal);
  assert.equal(signals[0]?.aborted, true);
});

test("does not cache a failed certificate fetch", async () => {
  const signingKey = await createSigningKey();
  const token = await signToken(signingKey.privateKey, accessPayload());
  let calls = 0;
  const flakyFetch: typeof fetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error("network down");
    return Response.json({ keys: [signingKey.key] });
  };
  const authorize = createAccessAuthorizer(signingKey, {
    loadAccessKeys: (domain) => fetchCloudflareAccessKeys(domain, { fetch: flakyFetch }),
  });
  const url = "https://klein.example.com/api/health";

  assert.equal(await authorize(requestWithToken(url, token)), false);
  assert.equal(await authorize(requestWithToken(url, token)), true);
  assert.equal(calls, 2);
});

test("recognizes loopback host spellings", () => {
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("::1"), true);
  assert.equal(isLoopbackHost("[::1]"), true);
  assert.equal(isLoopbackHost("0.0.0.0"), false);
});

test("refuses a non-loopback bind when the tunnel is enabled", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "0.0.0.0",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
      }),
    /loopback host/u,
  );
});

test("refuses a non-loopback bind without request authorization", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "0.0.0.0",
        port: 0,
        staticDirectory: "/nonexistent",
      }),
    /loopback host/u,
  );
});

test("refuses the tunnel when the owner email is missing", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "127.0.0.1",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
        allowedHosts: ["klein.example.com"],
      }),
    /owner\.email/u,
  );
});

test("refuses the tunnel without an allowed public hostname", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "127.0.0.1",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
        ownerEmail: "owner@example.com",
      }),
    /allowedHosts/u,
  );
});

test("refuses the tunnel without a Cloudflare Access team domain", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "127.0.0.1",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
        ownerEmail: "owner@example.com",
        allowedHosts: ["klein.example.com"],
        cloudflareAudience: audience,
      }),
    /teamDomain/u,
  );
});

test("refuses the tunnel without a Cloudflare Access audience", async () => {
  await assert.rejects(
    () =>
      startWebUi({
        ...createStubWebUiDependencies(),
        host: "127.0.0.1",
        port: 0,
        staticDirectory: "/nonexistent",
        cloudflaredEnabled: true,
        tunnelToken: "token",
        ownerEmail: "owner@example.com",
        allowedHosts: ["klein.example.com"],
        cloudflareTeamDomain: teamDomain,
      }),
    /audience/u,
  );
});
