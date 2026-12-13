import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import type { SiteLogin } from "../domain/site-login";
import { SecretCipher, secretKeyPath } from "../../../modules/secrets/infrastructure/secret-cipher";
import { FileSiteLoginStore } from "./file-site-login-store";

function createStore(agentDir: string): FileSiteLoginStore {
  return new FileSiteLoginStore(agentDir, new SecretCipher(secretKeyPath(agentDir)));
}

const login: SiteLogin = {
  service: "example",
  loginUrl: "https://example.com/login",
  verifyUrl: "https://example.com/account",
  credentials: {
    username: "alice@example.test",
    password: "correct horse battery staple",
    totpSecret: "JBSWY3DPEHPK3PXP",
  },
  credentialsUpdatedAt: "2026-01-01T00:00:00.000Z",
  approval: {
    kind: "owner-supplied-credentials",
    approvedAt: "2026-01-01T00:00:00.000Z",
  },
  state: {
    kind: "verified",
    verifiedAt: "2026-01-01T01:00:00.000Z",
    session: {
      cookies: [
        {
          name: "sid",
          value: "session-cookie-value",
          domain: "example.com",
          path: "/",
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
        },
      ],
      capturedAt: "2026-01-01T01:00:00.000Z",
      verifiedUrl: "https://example.com/account",
      title: "Account",
    },
  },
  lastVerifiedAt: "2026-01-01T01:00:00.000Z",
  updatedAt: "2026-01-01T01:00:00.000Z",
};

test("encrypts credentials and session cookies on disk", async () => {
  await using temp = await createTempDir("klein-site-login-store-");
  const store = createStore(temp.path);

  await store.save("123", login);

  const filePath = join(temp.path, "users", "123", "credentials", "site-logins", "example.json");
  const raw = await readFile(filePath, "utf8");
  const secretValues = [
    login.credentials.username,
    login.credentials.password,
    login.credentials.totpSecret ?? "",
    "session-cookie-value",
  ];
  for (const value of secretValues) {
    assert.equal(raw.includes(value), false);
  }
  assert.match(raw, /"algorithm": "aes-256-gcm"/u);
  if (process.platform !== "win32") {
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    assert.equal(
      (await stat(join(temp.path, "users", "123", "credentials", "site-logins"))).mode & 0o777,
      0o700,
    );
  }

  assert.deepEqual(await store.get("123", "example"), login);
});

test("does not decrypt another user's login", async () => {
  await using temp = await createTempDir("klein-site-login-store-user-");
  const store = createStore(temp.path);
  await store.save("123", login);

  const source = join(temp.path, "users", "123", "credentials", "site-logins", "example.json");
  const targetDirectory = join(temp.path, "users", "456", "credentials", "site-logins");
  await mkdir(targetDirectory, { recursive: true });
  await copyFile(source, join(targetDirectory, "example.json"));

  await assert.rejects(store.get("456", "example"), /Failed to decrypt site login: example/u);
});

test("deletes a saved login", async () => {
  await using temp = await createTempDir("klein-site-login-store-delete-");
  const store = createStore(temp.path);
  await store.save("123", login);

  assert.equal(await store.delete("123", "example"), true);
  assert.equal(await store.delete("123", "example"), false);
  assert.equal(await store.get("123", "example"), undefined);
});
