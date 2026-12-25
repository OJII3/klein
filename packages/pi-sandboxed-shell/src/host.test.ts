import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, resolve } from "node:path";
import test from "node:test";

import { createHostBashTool, hostShellEnvironment, runHostCommand } from "./host";
import { createSandboxedBashTool } from "./sandbox";
import { ShellCommandTimeoutError } from "./shell-command-error";
import { createSandboxEnvironment, ensureSandboxEnvironment } from "./testing/sandbox-environment";
import { createTempDir } from "./testing/temp-dir";

test("builds a host shell environment from an allowlist", () => {
  const environment = hostShellEnvironment(
    {
      HOME: "/home/other",
      PATH: "/usr/bin:/bin:",
      LANG: "ja_JP.UTF-8",
      TMPDIR: "/var/tmp/owner",
      PI_SESSION_ID: "session-1",
      PI_CODING_AGENT_DIR: "/srv/klein",
      DISCORD_BOT_TOKEN: "discord-token",
      OPENCODE_API_KEY: "opencode-key",
      TUNNEL_TOKEN: "tunnel-token",
      CONFIG_PATH: "/srv/klein/config.json",
    },
    "/home/klein",
  );

  assert.equal(environment.HOME, "/home/klein");
  assert.equal(environment.LANG, "ja_JP.UTF-8");
  assert.equal(environment.TERM, "dumb");
  assert.equal(environment.TMPDIR, "/var/tmp/owner");
  assert.equal(environment.PI_SESSION_ID, "session-1");
  assert.equal(environment.PATH?.split(delimiter)[0], resolve("/home/klein", ".local", "bin"));
  assert.ok(!environment.PATH?.split(delimiter).includes(""));
  for (const name of [
    "DISCORD_BOT_TOKEN",
    "OPENCODE_API_KEY",
    "TUNNEL_TOKEN",
    "CONFIG_PATH",
    "PI_CODING_AGENT_DIR",
  ]) {
    assert.equal(environment[name], undefined);
  }
});

test("adds the browser profile and display to the host shell environment", () => {
  const environment = hostShellEnvironment({ PATH: "/usr/bin:/bin" }, "/home/klein", {
    workerEnvironment: {
      AGENT_BROWSER_PROFILE: "/home/klein/.klein/browser",
      DISPLAY: ":98",
    },
  });

  assert.equal(environment.AGENT_BROWSER_PROFILE, "/home/klein/.klein/browser");
  assert.equal(environment.DISPLAY, ":98");
});

test("adds secret environment aliases to the host shell environment", () => {
  const environment = hostShellEnvironment({ PATH: "/usr/bin:/bin" }, "/home/klein", {
    secretEnvironment: { KLEIN_SECRET_EXAMPLE_TOKEN: "secret-value" },
  });

  assert.equal(environment.KLEIN_SECRET_EXAMPLE_TOKEN, "secret-value");
});

test("rejects secret aliases that replace reserved host shell variables", () => {
  for (const name of ["PATH", "HOME", "LANG"]) {
    assert.throws(
      () =>
        hostShellEnvironment({ PATH: "/usr/bin:/bin" }, "/home/klein", {
          secretEnvironment: { [name]: "value" },
        }),
      new RegExp(`Secret environment variable ${name} conflicts`, "u"),
    );
  }
  assert.throws(
    () =>
      hostShellEnvironment({ PATH: "/usr/bin:/bin" }, "/home/klein", {
        workerEnvironment: { AGENT_BROWSER_PROFILE: "/tmp/profile" },
        secretEnvironment: { AGENT_BROWSER_PROFILE: "value" },
      }),
    /conflicts with a reserved shell variable/u,
  );
});

test("honors configured host and Pi session environment allowlists", () => {
  const environment = hostShellEnvironment(
    {
      PATH: "/usr/bin:/bin",
      CUSTOM_TOKEN: "custom",
      PI_SESSION_ID: "session-1",
      TZ: "Asia/Tokyo",
    },
    "/home/klein",
    {
      hostEnvironmentVariables: ["CUSTOM_TOKEN"],
      piSessionEnvironmentVariables: ["PI_SESSION_ID"],
    },
  );

  assert.equal(environment.CUSTOM_TOKEN, "custom");
  assert.equal(environment.PI_SESSION_ID, "session-1");
  assert.equal(environment.TZ, undefined);
});

test("runs host commands in the home with only allowed variables", async () => {
  await using temp = await createTempDir("klein-host-shell-");
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  process.env.DISCORD_BOT_TOKEN = "host-token";
  try {
    const result = await runHostCommand(
      temp.path,
      [
        "pwd",
        'printf "HOME=%s\\n" "$HOME"',
        'printf "SECRET=%s\\n" "$KLEIN_SECRET_TEST_TOKEN"',
        'printf "DISCORD=%s\\n" "${DISCORD_BOT_TOKEN-missing}"',
      ].join("\n"),
      { secretEnvironment: { KLEIN_SECRET_TEST_TOKEN: "secret-value" } },
    );

    assert.equal(result.exitCode, 0);
    assert.equal(result.truncated, false);
    const lines = result.output.split("\n");
    assert.equal(lines[0], temp.path);
    assert.ok(lines.includes(`HOME=${temp.path}`));
    assert.ok(lines.includes("SECRET=secret-value"));
    assert.ok(lines.includes("DISCORD=missing"));
  } finally {
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
  }
});

test("uses the injected host environment for host commands", async () => {
  await using temp = await createTempDir("klein-host-shell-injected-");
  const previousLang = process.env.LANG;
  const previousToken = process.env.DISCORD_BOT_TOKEN;
  process.env.LANG = "C";
  process.env.DISCORD_BOT_TOKEN = "process-token";
  try {
    const result = await runHostCommand(
      temp.path,
      ['printf "LANG=%s\\n" "$LANG"', 'printf "DISCORD=%s\\n" "${DISCORD_BOT_TOKEN-missing}"'].join(
        "\n",
      ),
      {},
      {
        PATH: process.env.PATH,
        LANG: "ja_JP.UTF-8",
        DISCORD_BOT_TOKEN: "injected-token",
      },
    );

    assert.equal(result.exitCode, 0);
    assert.match(result.output, /LANG=ja_JP\.UTF-8/u);
    assert.match(result.output, /DISCORD=missing/u);
  } finally {
    if (previousLang === undefined) delete process.env.LANG;
    else process.env.LANG = previousLang;
    if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = previousToken;
  }
});

test("passes the injected host environment to the sandbox shell tool", async () => {
  await using temp = await createTempDir("klein-sandbox-shell-tool-");
  const environment = ensureSandboxEnvironment(createSandboxEnvironment(temp.path, "123"));
  const hostBin = resolve(temp.path, "host-bin");
  const marker = resolve(temp.path, "sandbox-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf ran > '${marker.replaceAll("'", "'\\''")}'\n`,
    { mode: 0o755 },
  );
  const tool = createSandboxedBashTool(environment, { hostEnvironment: { PATH: hostBin } });

  await tool.execute("call", { command: "echo ok" }, undefined, undefined);

  assert.equal(await readFile(marker, "utf8"), "ran");
});

test("uses the injected host environment for host shell tools", async () => {
  await using temp = await createTempDir("klein-host-shell-tool-");
  const tool = createHostBashTool(temp.path, {
    hostEnvironment: { PATH: process.env.PATH, LANG: "ja_JP.UTF-8" },
  });

  const result = await tool.execute(
    "call",
    { command: 'printf "%s" "$LANG"' },
    undefined,
    undefined,
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(text?.type === "text" ? text.text : undefined, "ja_JP.UTF-8");
});

test("forwards secret environment entries to host shell tools", async () => {
  await using temp = await createTempDir("klein-host-shell-tool-secret-");
  const tool = createHostBashTool(temp.path, {
    hostEnvironment: { PATH: process.env.PATH },
    secretEnvironment: { KLEIN_SECRET_TEST_TOKEN: "secret-value" },
  });

  const result = await tool.execute(
    "call",
    { command: 'printf "%s" "$KLEIN_SECRET_TEST_TOKEN"' },
    undefined,
    undefined,
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(text?.type === "text" ? text.text : undefined, "secret-value");
});

test("reports a host command timeout as a typed shell command timeout", async () => {
  await using temp = await createTempDir("klein-host-shell-timeout-");

  await assert.rejects(
    runHostCommand(temp.path, "sleep 10", { timeoutSeconds: 0.2 }),
    (error: unknown) => {
      assert.ok(error instanceof ShellCommandTimeoutError);
      assert.equal(error.code, "timeout");
      assert.equal(error.message, "timeout:0.2");
      return true;
    },
  );
});
