import assert from "node:assert/strict";
import test from "node:test";

import { resolveCredentials } from "./credentials";

const BOT_TOKEN = "discord-bot-token";

test("reads the Discord bot token and the optional credentials", () => {
  const credentials = resolveCredentials({
    modelsInUse: [{ provider: "google", model: "main-model" }],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      TUNNEL_TOKEN: "tunnel-token",
    },
  });

  assert.equal(credentials.discordBotToken, BOT_TOKEN);
  assert.equal(credentials.tunnelToken, "tunnel-token");
  assert.equal(credentials.providerApiKeys.get("opencode-go"), undefined);
  assert.equal(credentials.providerApiKeys.get("openkodo"), undefined);
});

test("requires the Discord bot token", () => {
  assert.throws(
    () => resolveCredentials({ modelsInUse: [], environment: {} }),
    /DISCORD_BOT_TOKEN is required/,
  );
});

test("requires the OpenCode API key only when an OpenCode model is in use", () => {
  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "google", model: "main-model" }],
      environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
    }),
  );

  assert.throws(
    () =>
      resolveCredentials({
        modelsInUse: [{ provider: "opencode-go", model: "main-model" }],
        environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
      }),
    /OPENCODE_API_KEY is required/,
  );
});

test("requires the OpenKodo API key only when an OpenKodo model is in use", () => {
  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "google", model: "main-model" }],
      environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
    }),
  );

  assert.throws(
    () =>
      resolveCredentials({
        modelsInUse: [{ provider: "openkodo", model: "deepseek-v4.1-flash-1214" }],
        environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
      }),
    /OPENKODO_API_KEY is required/,
  );

  const credentials = resolveCredentials({
    modelsInUse: [{ provider: "openkodo", model: "deepseek-v4.1-flash-1214" }],
    environment: { DISCORD_BOT_TOKEN: BOT_TOKEN, OPENKODO_API_KEY: "openkodo-key" },
  });
  assert.equal(credentials.providerApiKeys.get("openkodo"), "openkodo-key");
});

test("requires the Fireworks Nexus API key only when a Fireworks Nexus model is in use", () => {
  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "google", model: "main-model" }],
      environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
    }),
  );

  assert.throws(
    () =>
      resolveCredentials({
        modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
        environment: { DISCORD_BOT_TOKEN: BOT_TOKEN },
      }),
    /FIREWORKS_NEXUS_API_KEY or FIREWORKS_API_KEY is required/,
  );

  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
      environment: { DISCORD_BOT_TOKEN: BOT_TOKEN, FIREWORKS_NEXUS_API_KEY: "nexus-key" },
    }),
  );

  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
      environment: { DISCORD_BOT_TOKEN: BOT_TOKEN, FIREWORKS_API_KEY: "fireworks-key" },
    }),
  );

  assert.doesNotThrow(() =>
    resolveCredentials({
      modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
      environment: {
        DISCORD_BOT_TOKEN: BOT_TOKEN,
        FIREWORKS_NEXUS_API_KEY: "nexus-key",
        FIREWORKS_API_KEY: "fireworks-key",
      },
    }),
  );

  assert.throws(
    () =>
      resolveCredentials({
        modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
        environment: {
          DISCORD_BOT_TOKEN: BOT_TOKEN,
          FIREWORKS_NEXUS_API_KEY: "",
          FIREWORKS_API_KEY: "",
        },
      }),
    /FIREWORKS_NEXUS_API_KEY or FIREWORKS_API_KEY is required/,
  );

  assert.throws(
    () =>
      resolveCredentials({
        modelsInUse: [{ provider: "fireworks-nexus", model: "auto" }],
        environment: { DISCORD_BOT_TOKEN: BOT_TOKEN, FIREWORKS_NEXUS_API_KEY: "" },
      }),
    /FIREWORKS_NEXUS_API_KEY or FIREWORKS_API_KEY is required/,
  );
});

test("treats empty values as missing", () => {
  assert.throws(
    () => resolveCredentials({ modelsInUse: [], environment: { DISCORD_BOT_TOKEN: "" } }),
    /DISCORD_BOT_TOKEN is required/,
  );

  const credentials = resolveCredentials({
    modelsInUse: [],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      TUNNEL_TOKEN: "",
    },
  });

  assert.equal(credentials.tunnelToken, undefined);
});

test("reads provider API keys from the configured environment variables", () => {
  const credentials = resolveCredentials({
    modelsInUse: [],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      OPENCODE_API_KEY: "opencode-key",
      OPENKODO_KEY: "openkodo-key",
      FIREWORKS_API_KEY: "fireworks-key",
    },
  });

  assert.equal(credentials.providerApiKeys.get("opencode-go"), "opencode-key");
  assert.equal(credentials.providerApiKeys.get("openkodo"), "openkodo-key");
  assert.equal(credentials.providerApiKeys.get("fireworks-nexus"), "fireworks-key");
});
