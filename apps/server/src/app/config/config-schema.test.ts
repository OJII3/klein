import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { test } from "bun:test";
import { Check } from "typebox/value";

import { parseJson } from "@shared/kernel/type-guards";
import { renderConfigSchema } from "../../../scripts/generate-config-schema";
import { ConfigSchema } from "./config-schema";

function createConfig(
  proactivity?: unknown,
  surfaceRewrite?: unknown,
  workerResultTranslate?: unknown,
  worker?: unknown,
): unknown {
  return {
    version: 1,
    llm: {
      provider: "opencode-go",
      model: "main-model",
      ...(surfaceRewrite === undefined ? {} : { surfaceRewrite }),
      ...(workerResultTranslate === undefined ? {} : { workerResultTranslate }),
      ...(worker === undefined ? {} : { worker }),
    },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    features: {
      sharedMemory: { enabled: false },
      ...(proactivity ? { proactivity } : {}),
      minecraft: { enabled: false },
    },
  };
}

test("accepts check-in times and quiet hours in HH:MM", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          times: ["08:30", "21:30"],
          quietHours: { start: "23:00", end: "07:00" },
          maxPerDay: 2,
        },
      }),
    ),
    true,
  );
});

test("rejects check-in times outside a valid 24-hour clock", () => {
  for (const time of ["8:30", "24:00", "08:60"]) {
    assert.equal(
      Check(
        ConfigSchema,
        createConfig({
          enabled: true,
          checkIns: { enabled: true, times: [time] },
        }),
      ),
      false,
    );
  }
});

test("accepts a local OpenAI-compatible provider for the conversation model", () => {
  assert.equal(
    Check(ConfigSchema, {
      version: 1,
      llm: { provider: "local-qwen", model: "qwen4-35b-a3b-ud-iq4_xs" },
      runtime: { agentDir: "/tmp/klein-agent" },
      discord: { access: { default: "deny", directMessages: "deny" } },
      features: { sharedMemory: { enabled: false }, minecraft: { enabled: false } },
    }),
    true,
  );
});

test("accepts a surface rewrite model block", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, {
        provider: "opencode-go",
        model: "qwen3.8-flash",
        thinkingLevel: "off",
        prefilter: "wordlist",
        timeoutMs: 2500,
      }),
    ),
    true,
  );
  for (const mode of ["before-send", "context-only"]) {
    for (const format of ["json", "plamo-rewrite"]) {
      for (const prefilter of ["wordlist", "off"]) {
        assert.equal(
          Check(
            ConfigSchema,
            createConfig(undefined, {
              provider: "local-plamo",
              model: "plamo-3-instruct",
              mode,
              format,
              prefilter,
              timeoutMs: 15000,
            }),
          ),
          true,
        );
      }
    }
  }
});

test("rejects invalid surface rewrite configuration", () => {
  for (const surfaceRewrite of [
    {
      provider: "opencode-go",
      model: "qwen3.8-flash",
      timeoutMs: 0,
    },
    {
      provider: "opencode-go",
      model: "qwen3.8-flash",
      timeoutMs: 60001,
    },
    {
      provider: "opencode-go",
      model: "qwen3.8-flash",
      mode: "after-send",
    },
    {
      provider: "local-plamo-rewrite",
      model: "plamo-3-rewrite-0.8b",
      format: "pfml2",
    },
    {
      provider: "local-plamo-rewrite",
      model: "plamo-3-rewrite-0.8b",
      prefilter: "on",
    },
    {
      provider: "opencode-go",
      model: "qwen3.8-flash",
      unknown: true,
    },
  ]) {
    assert.equal(Check(ConfigSchema, createConfig(undefined, surfaceRewrite)), false);
  }
});

test("accepts a worker result translate model block", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, undefined, {
        provider: "local-plamo",
        model: "plamo-3-translate-8b",
      }),
    ),
    true,
  );
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, undefined, {
        provider: "local-plamo",
        model: "plamo-3-translate-8b",
        targetLanguage: "ja",
        form: "plain",
        timeoutMs: 10000,
      }),
    ),
    true,
  );
});

test("rejects invalid worker result translate configuration", () => {
  for (const workerResultTranslate of [
    {
      provider: "local-plamo",
      model: "plamo-3-translate-8b",
      form: "casual",
    },
    {
      provider: "local-plamo",
      model: "plamo-3-translate-8b",
      timeoutMs: 0,
    },
    {
      provider: "local-plamo",
      model: "plamo-3-translate-8b",
      timeoutMs: 60001,
    },
    {
      provider: "local-plamo",
      model: "plamo-3-translate-8b",
      unknown: true,
    },
  ]) {
    assert.equal(
      Check(ConfigSchema, createConfig(undefined, undefined, workerResultTranslate)),
      false,
    );
  }
});

test("accepts a worker model block", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, undefined, undefined, {
        provider: "opencode-go",
        model: "muse-ember-1.1-free",
      }),
    ),
    true,
  );
  assert.equal(
    Check(
      ConfigSchema,
      createConfig(undefined, undefined, undefined, {
        provider: "opencode-go",
        model: "muse-ember-1.1-free",
        thinkingLevel: "low",
      }),
    ),
    true,
  );
});

test("rejects invalid worker model configuration", () => {
  for (const worker of [
    {
      provider: "opencode-go",
      model: "muse-ember-1.1-free",
      thinkingLevel: "extreme",
    },
    {
      provider: "opencode-go",
      model: "muse-ember-1.1-free",
      unknown: true,
    },
  ]) {
    assert.equal(Check(ConfigSchema, createConfig(undefined, undefined, undefined, worker)), false);
  }
});

test("rejects malformed check-in quiet hours", () => {
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          quietHours: { start: "23:00", end: "25:00" },
        },
      }),
    ),
    false,
  );
  assert.equal(
    Check(
      ConfigSchema,
      createConfig({
        enabled: true,
        checkIns: {
          enabled: true,
          quietHours: { start: "23:00" },
        },
      }),
    ),
    false,
  );
});

test("keeps the example config schema-valid", async () => {
  const example = parseJson(
    await readFile(resolve(process.cwd(), "config/config.example.json"), "utf8"),
  );
  assert.equal(Check(ConfigSchema, example), true);
});

test("accepts the owner email and Web UI host allowlist", () => {
  const config = {
    version: 1,
    llm: { provider: "opencode-go", model: "main-model" },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    owner: { email: "owner@example.com", discord: { userId: "123" } },
    features: {
      sharedMemory: { enabled: false },
      minecraft: { enabled: false },
      webui: { enabled: true, allowedHosts: ["klein.example.com"] },
    },
  };
  assert.equal(Check(ConfigSchema, config), true);
  assert.equal(
    Check(ConfigSchema, {
      ...config,
      owner: { email: "not-an-email", discord: { userId: "123" } },
    }),
    false,
  );
  assert.equal(
    Check(ConfigSchema, {
      ...config,
      features: {
        ...config.features,
        webui: { enabled: true, allowedHosts: [] },
      },
    }),
    false,
  );
  assert.equal(
    Check(ConfigSchema, {
      ...config,
      features: {
        ...config.features,
        webui: { enabled: true, allowedHosts: ["https://klein.example.com"] },
      },
    }),
    false,
  );
});

test("accepts Cloudflare Access team domain and audience on the Web UI tunnel", () => {
  const base = {
    version: 1,
    llm: { provider: "opencode-go", model: "main-model" },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    features: {
      sharedMemory: { enabled: false },
      minecraft: { enabled: false },
    },
  };
  assert.equal(
    Check(ConfigSchema, {
      ...base,
      features: {
        ...base.features,
        webui: {
          enabled: true,
          cloudflared: {
            enabled: true,
            teamDomain: "klein.cloudflareaccess.com",
            audience: "aud-tag-123",
          },
        },
      },
    }),
    true,
  );
  assert.equal(
    Check(ConfigSchema, {
      ...base,
      features: {
        ...base.features,
        webui: {
          enabled: true,
          cloudflared: { enabled: true, teamDomain: "https://klein.cloudflareaccess.com" },
        },
      },
    }),
    false,
  );
});

test("keeps the checked-in config schema generated from ConfigSchema", async () => {
  const checkedIn = await readFile(resolve(process.cwd(), "config/config.schema.json"), "utf8");
  assert.equal(
    checkedIn,
    renderConfigSchema(),
    "config/config.schema.json is stale. Run `bun run generate:config-schema` and commit the result.",
  );
});
