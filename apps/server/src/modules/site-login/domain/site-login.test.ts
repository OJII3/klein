import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  generateTotp,
  isSiteLoginUrl,
  siteLoginFromSecret,
  type Sha1HashFunction,
  type SiteLoginSecretSnapshot,
} from "./site-login";

const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const hashSha1: Sha1HashFunction = (data) =>
  new Uint8Array(createHash("sha1").update(data).digest());

test("generates RFC 6238 codes", () => {
  assert.equal(generateTotp(RFC_SECRET, new Date(59_000), hashSha1), "287082");
  assert.equal(generateTotp(RFC_SECRET, new Date(1_111_111_109_000), hashSha1), "081804");
  assert.equal(generateTotp(RFC_SECRET, new Date(1_234_567_890_000), hashSha1), "005924");
});

test("rejects invalid TOTP secrets without echoing them", () => {
  const secret = "not-a-base32-secret!";
  assert.throws(
    () => generateTotp(secret, new Date(), hashSha1),
    (error: unknown) => error instanceof Error && !error.message.includes(secret),
  );
});

test("accepts only http and https login urls", () => {
  assert.equal(isSiteLoginUrl("https://example.com/login"), true);
  assert.equal(isSiteLoginUrl("http://127.0.0.1:3000/login"), true);
  assert.equal(isSiteLoginUrl("file:///tmp/login.html"), false);
  assert.equal(isSiteLoginUrl("javascript:alert(1)"), false);
  assert.equal(isSiteLoginUrl("not a url"), false);
  assert.equal(isSiteLoginUrl("https://alice:secret@example.com/login"), false);
});

test("builds a login from owner-supplied secret fields", () => {
  const secret: SiteLoginSecretSnapshot = {
    values: {
      loginUrl: "https://example.com/login",
      verifyUrl: "https://example.com/account",
      username: "alice@example.test",
      password: "correct horse battery staple",
      totpSecret: RFC_SECRET,
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const login = siteLoginFromSecret("example", secret, new Date("2026-01-01T01:00:00.000Z"));

  assert.ok(login);
  assert.equal(login.service, "example");
  assert.equal(login.loginUrl, secret.values.loginUrl);
  assert.equal(login.verifyUrl, secret.values.verifyUrl);
  assert.deepEqual(login.credentials, {
    username: "alice@example.test",
    password: "correct horse battery staple",
    totpSecret: RFC_SECRET,
  });
  assert.deepEqual(login.approval, {
    kind: "owner-supplied-credentials",
    approvedAt: secret.updatedAt,
  });
  assert.deepEqual(login.state, { kind: "never-verified" });
});

test("refuses incomplete or unsafe login secrets", () => {
  const now = new Date("2026-01-01T01:00:00.000Z");
  const base = {
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  assert.equal(
    siteLoginFromSecret(
      "example",
      { ...base, values: { loginUrl: "https://example.com/login", username: "alice" } },
      now,
    ),
    undefined,
  );
  assert.equal(
    siteLoginFromSecret(
      "example",
      {
        ...base,
        values: { loginUrl: "file:///tmp/login.html", username: "alice", password: "secret" },
      },
      now,
    ),
    undefined,
  );
  assert.equal(
    siteLoginFromSecret(
      "example",
      {
        ...base,
        values: {
          loginUrl: "https://example.com/login",
          username: "alice",
          password: "secret",
          totpSecret: "not valid 0",
        },
      },
      now,
    ),
    undefined,
  );
});
