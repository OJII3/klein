import assert from "node:assert/strict";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import { isRecord } from "@shared/kernel/type-guards";
import { FileSecretStore } from "./file-secret-store";
import { secretAdditionalData } from "../ports/secret-cipher";
import { SecretCipher, secretKeyPath } from "./secret-cipher";

test("encrypts every secret value and lists only metadata", async () => {
  await using temp = await createTempDir("klein-secret-store-");
  const store = new FileSecretStore(temp.path, new SecretCipher(secretKeyPath(temp.path)));

  const summary = await store.save("123", {
    service: "github",
    label: "GitHub",
    fields: [
      { key: "username", label: "ユーザー名" },
      { key: "token", label: "トークン", env: "GH_TOKEN" },
    ],
    allowedCommands: ["gh auth status"],
    values: { username: "octocat", token: "ghp_very-secret-token" },
    updatedAt: "2026-11-22T00:00:00.000Z",
  });

  assert.deepEqual(summary, {
    service: "github",
    label: "GitHub",
    fields: [
      { key: "username", label: "ユーザー名" },
      { key: "token", label: "トークン", env: "GH_TOKEN" },
    ],
    allowedCommands: ["gh auth status"],
    updatedAt: "2026-11-22T00:00:00.000Z",
  });

  const filePath = join(temp.path, "users", "123", "credentials", "secrets", "github.json");
  const raw = await readFile(filePath, "utf8");
  assert.doesNotMatch(raw, /octocat|ghp_very-secret-token/u);
  assert.match(raw, /"algorithm": "aes-256-gcm"/u);
  if (process.platform !== "win32") {
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
    assert.equal((await stat(secretKeyPath(temp.path))).mode & 0o777, 0o600);
  }

  assert.deepEqual(await store.read("123", "github"), {
    service: "github",
    label: "GitHub",
    fields: [
      { key: "username", label: "ユーザー名" },
      { key: "token", label: "トークン", env: "GH_TOKEN" },
    ],
    allowedCommands: ["gh auth status"],
    values: { username: "octocat", token: "ghp_very-secret-token" },
    updatedAt: "2026-11-22T00:00:00.000Z",
  });
  assert.deepEqual(await store.list("123"), [summary]);
});

test("replaces a service and deletes it", async () => {
  await using temp = await createTempDir("klein-secret-store-replace-");
  const store = new FileSecretStore(temp.path, new SecretCipher(secretKeyPath(temp.path)));
  const base = {
    service: "example",
    label: "Example",
    fields: [{ key: "token", label: "Token" }],
    allowedCommands: ["example-cli"],
  };

  await store.save("123", {
    ...base,
    values: { token: "first-value" },
    updatedAt: "2026-11-22T00:00:00.000Z",
  });
  await store.save("123", {
    ...base,
    values: { token: "second-value" },
    updatedAt: "2026-11-22T01:00:00.000Z",
  });

  assert.equal((await store.read("123", "example"))?.values.token, "second-value");
  assert.equal(await store.delete("123", "example"), true);
  assert.equal(await store.delete("123", "example"), false);
  assert.equal(await store.read("123", "example"), undefined);
});

test("loads a legacy secret without an approved command scope as unusable", async () => {
  await using temp = await createTempDir("klein-secret-store-legacy-");
  const store = new FileSecretStore(temp.path, new SecretCipher(secretKeyPath(temp.path)));
  await store.save("123", {
    service: "github",
    label: "GitHub",
    fields: [{ key: "token", label: "Token" }],
    allowedCommands: ["gh auth status"],
    values: { token: "legacy-value" },
    updatedAt: "2026-11-22T00:00:00.000Z",
  });
  const path = join(temp.path, "users", "123", "credentials", "secrets", "github.json");
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!isRecord(raw)) {
    throw new Error("Expected the secret file to be a JSON object");
  }
  const legacy = { ...raw };
  delete legacy.allowedCommands;
  await writeFile(path, JSON.stringify(legacy), "utf8");

  const read = await store.read("123", "github");
  assert.deepEqual(read?.allowedCommands, []);
  assert.equal(read?.values.token, "legacy-value");
});

test("binds ciphertext to the user and service", async () => {
  await using temp = await createTempDir("klein-secret-cipher-");
  const cipher = new SecretCipher(secretKeyPath(temp.path));
  const payload = cipher.encrypt("secret", secretAdditionalData("123", "github"));

  assert.equal(cipher.decrypt(payload, secretAdditionalData("123", "github")), "secret");
  assert.throws(
    () => cipher.decrypt(payload, secretAdditionalData("456", "github")),
    /unable to authenticate|bad decrypt|Unsupported state/iu,
  );
});

test("refuses to decrypt after the key file is lost", async () => {
  await using temp = await createTempDir("klein-secret-cipher-lost-");
  const keyPath = secretKeyPath(temp.path);
  const payload = new SecretCipher(keyPath).encrypt(
    "secret",
    secretAdditionalData("123", "github"),
  );
  await rm(keyPath);

  const fresh = new SecretCipher(keyPath);
  assert.throws(
    () => fresh.decrypt(payload, secretAdditionalData("123", "github")),
    /Secret key is missing/u,
  );
});
