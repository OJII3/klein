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
  assert.equal(credentials.openCodeGoApiKey, undefined);
  assert.equal(credentials.openKodoApiKey, undefined);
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
  assert.equal(credentials.openKodoApiKey, "openkodo-key");
});

test("reads optional Slack tokens when both are set", () => {
  const credentials = resolveCredentials({
    modelsInUse: [],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      SLACK_USER_TOKEN: "slack-user-token",
      SLACK_APP_TOKEN: "slack-app-token",
    },
  });

  assert.equal(credentials.slackUserToken, "slack-user-token");
  assert.equal(credentials.slackAppToken, "slack-app-token");
});

test("leaves Slack disabled when either token is missing", () => {
  const withoutUserToken = resolveCredentials({
    modelsInUse: [],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      SLACK_APP_TOKEN: "slack-app-token",
    },
  });
  assert.equal(withoutUserToken.slackUserToken, undefined);
  assert.equal(withoutUserToken.slackAppToken, "slack-app-token");

  const withoutAppToken = resolveCredentials({
    modelsInUse: [],
    environment: {
      DISCORD_BOT_TOKEN: BOT_TOKEN,
      SLACK_USER_TOKEN: "slack-user-token",
    },
  });
  assert.equal(withoutAppToken.slackUserToken, "slack-user-token");
  assert.equal(withoutAppToken.slackAppToken, undefined);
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
      SLACK_USER_TOKEN: "",
      SLACK_APP_TOKEN: "",
    },
  });

  assert.equal(credentials.tunnelToken, undefined);
  assert.equal(credentials.slackUserToken, undefined);
  assert.equal(credentials.slackAppToken, undefined);
});
