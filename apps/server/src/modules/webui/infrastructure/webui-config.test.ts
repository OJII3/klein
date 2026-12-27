import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import test from "node:test";
import { join } from "node:path";

import { resolveWebUiConfig, resolveWebUiStaticDirectory } from "./webui-config";
import { createTempDir } from "../../../testing/temp-dir";

interface TestAppConfig {
  readonly version: 1;
  readonly llm: { readonly provider: string; readonly model: string };
  readonly runtime: { readonly agentDir: string; readonly logDir?: string };
  readonly discord: {
    readonly access: { readonly default: string; readonly directMessages: string };
  };
  readonly features: {
    readonly sharedMemory: { readonly enabled: boolean };
    readonly minecraft: { readonly enabled: boolean };
    readonly webui?: {
      readonly enabled: boolean;
      readonly allowedHosts?: readonly string[];
      readonly cloudflared?: {
        readonly enabled: boolean;
        readonly teamDomain?: string;
        readonly audience?: string;
      };
    };
  };
  readonly owner?: {
    readonly email?: string;
    readonly discord: { readonly userId: string };
  };
}

function createConfig(overrides: Partial<TestAppConfig> = {}): TestAppConfig {
  return {
    version: 1,
    llm: { provider: "opencode-go", model: "main-model" },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    features: { sharedMemory: { enabled: false }, minecraft: { enabled: false } },
    ...overrides,
  };
}

test("starts cloudflared only when the Web UI configuration enables it", () => {
  assert.equal(resolveWebUiConfig(createConfig()).cloudflaredEnabled, false);
  assert.equal(
    resolveWebUiConfig(
      createConfig({
        features: {
          sharedMemory: { enabled: false },
          minecraft: { enabled: false },
          webui: { enabled: true, cloudflared: { enabled: true } },
        },
      }),
    ).cloudflaredEnabled,
    true,
  );
});

test("resolves the Web UI owner email and allowed hosts", () => {
  const resolved = resolveWebUiConfig(
    createConfig({
      owner: { email: "owner@example.com", discord: { userId: "123" } },
      features: {
        sharedMemory: { enabled: false },
        minecraft: { enabled: false },
        webui: { enabled: true, allowedHosts: ["klein.example.com"] },
      },
    }),
  );

  assert.equal(resolved.ownerEmail, "owner@example.com");
  assert.deepEqual(resolved.allowedHosts, ["klein.example.com"]);
  assert.equal(resolveWebUiConfig(createConfig()).ownerEmail, undefined);
  assert.deepEqual(resolveWebUiConfig(createConfig()).allowedHosts, []);
  assert.equal(resolveWebUiConfig(createConfig()).cloudflareTeamDomain, undefined);
  assert.equal(resolveWebUiConfig(createConfig()).cloudflareAudience, undefined);
});

test("resolves the Cloudflare Access team domain and audience", () => {
  const resolved = resolveWebUiConfig(
    createConfig({
      owner: { email: "owner@example.com", discord: { userId: "123" } },
      features: {
        sharedMemory: { enabled: false },
        minecraft: { enabled: false },
        webui: {
          enabled: true,
          allowedHosts: ["klein.example.com"],
          cloudflared: {
            enabled: true,
            teamDomain: "klein.cloudflareaccess.com",
            audience: "aud-tag-123",
          },
        },
      },
    }),
  );

  assert.equal(resolved.cloudflaredEnabled, true);
  assert.equal(resolved.cloudflareTeamDomain, "klein.cloudflareaccess.com");
  assert.equal(resolved.cloudflareAudience, "aud-tag-123");
});

test("resolves bundled Web UI assets next to the server executable", async () => {
  await using temp = await createTempDir("klein-webui-config-");
  const rootDirectory = temp.path;

  const staticDirectory = join(rootDirectory, "dist", "web");
  await mkdir(staticDirectory, { recursive: true });

  assert.equal(
    resolveWebUiStaticDirectory(join(rootDirectory, "dist", "klein"), join(rootDirectory, "other")),
    staticDirectory,
  );
});

test("falls back to dist/web under the working directory for source runs", async () => {
  await using temp = await createTempDir("klein-webui-config-");
  const rootDirectory = temp.path;

  const staticDirectory = join(rootDirectory, "dist", "web");
  await mkdir(staticDirectory, { recursive: true });

  assert.equal(
    resolveWebUiStaticDirectory(join(rootDirectory, "src", "app", "bootstrap.ts"), rootDirectory),
    staticDirectory,
  );
});
