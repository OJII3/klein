import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  ensureUserEnvironment,
  resolveUserEnvironment,
  userEnvironmentKey,
} from "@shared/io/user-environment";
import { createTempDir } from "../../testing/temp-dir";
import {
  createStubExtensionToolContext,
  getRegisteredToolDefinition,
  loadTestExtension,
} from "./pi-test-helpers";
import {
  createWorkerShellBashExtension,
  resolveWorkerShell,
  workerSandboxCommandOptions,
  workerShellUserName,
} from "./pi-worker-shell";

test("gives owner workers a host shell and other linked workers a sandbox", async () => {
  await using temp = await createTempDir("klein-worker-shell-");
  const environment = ensureUserEnvironment(resolveUserEnvironment(temp.path, "123"));
  const homeDirectory = "/home/klein";

  const ownerShell = resolveWorkerShell({
    role: { kind: "worker", workerId: "owner-worker" },
    ownerFeaturesAllowed: true,
    environment,
    homeDirectory,
  });
  assert.deepEqual(ownerShell, { kind: "host", homeDirectory });

  const sandboxShell = resolveWorkerShell({
    role: { kind: "worker", workerId: "linked-worker" },
    ownerFeaturesAllowed: false,
    environment,
    homeDirectory,
  });
  assert.deepEqual(sandboxShell, { kind: "sandbox", environment });

  for (const role of [{ kind: "conversation" }, { kind: "standalone" }] as const) {
    assert.equal(
      resolveWorkerShell({ role, ownerFeaturesAllowed: true, environment, homeDirectory }),
      undefined,
    );
  }
  assert.equal(
    resolveWorkerShell({
      role: { kind: "worker", workerId: "public-worker" },
      ownerFeaturesAllowed: true,
      environment: undefined,
      homeDirectory,
    }),
    undefined,
  );
});

test("scopes sandbox shell users and secret mounts with Klein policy", () => {
  const environment = resolveUserEnvironment("/tmp/agent", "user/../456");
  const userName = workerShellUserName(environment);

  assert.equal(userName, `discord-${userEnvironmentKey("user/../456")}`);
  assert.equal(userName.includes("/"), false);
  assert.deepEqual(workerSandboxCommandOptions(environment), {
    userName,
    secretMountPath: "/run/klein/secrets.env",
  });
  assert.deepEqual(
    workerSandboxCommandOptions(environment, {
      timeoutSeconds: 5,
      secretEnvironment: { KLEIN_SECRET_TEST: "value" },
    }),
    {
      timeoutSeconds: 5,
      secretEnvironment: { KLEIN_SECRET_TEST: "value" },
      userName,
      secretMountPath: "/run/klein/secrets.env",
    },
  );
});

test("passes the injected host environment and browser environment to the host bash extension", async () => {
  await using temp = await createTempDir("klein-host-shell-tool-");
  const extension = await loadTestExtension(
    createWorkerShellBashExtension(
      { kind: "host", homeDirectory: temp.path },
      {
        hostEnvironment: {
          PATH: process.env.PATH,
          LANG: "ja_JP.UTF-8",
          CUSTOM_VALUE: "custom",
          TZ: "Asia/Tokyo",
          DISCORD_BOT_TOKEN: "secret",
        },
        workerEnvironment: {
          AGENT_BROWSER_PROFILE: "/home/klein/.klein/browser",
          DISPLAY: ":98",
        },
        hostEnvironmentVariables: ["CUSTOM_VALUE"],
      },
    ),
  );
  const tool = getRegisteredToolDefinition(extension.tools, "bash");
  const result = await tool.execute(
    "call",
    {
      command:
        'printf "%s|%s|%s|%s|%s|%s" "$LANG" "$CUSTOM_VALUE" "$TZ" "$AGENT_BROWSER_PROFILE" "$DISPLAY" "${DISCORD_BOT_TOKEN-missing}"',
    },
    undefined,
    undefined,
    createStubExtensionToolContext(),
  );
  const text = result.content.find((block) => block.type === "text");
  assert.equal(
    text?.type === "text" ? text.text : undefined,
    "ja_JP.UTF-8|custom||/home/klein/.klein/browser|:98|missing",
  );
});

test("passes the injected host environment and Klein sandbox policy to the sandbox bash extension", async () => {
  await using temp = await createTempDir("klein-sandbox-shell-tool-");
  const environment = ensureUserEnvironment(resolveUserEnvironment(temp.path, "123"));
  const hostBin = resolve(temp.path, "host-bin");
  const marker = resolve(temp.path, "sandbox-args");
  await mkdir(hostBin, { recursive: true });
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${marker.replaceAll("'", "'\\''")}'\n`,
    { mode: 0o755 },
  );
  const extension = await loadTestExtension(
    createWorkerShellBashExtension(
      { kind: "sandbox", environment },
      {
        hostEnvironment: { PATH: hostBin },
        secretEnvironment: { KLEIN_SECRET_TEST_TOKEN: "secret-value" },
      },
    ),
  );
  const tool = getRegisteredToolDefinition(extension.tools, "bash");

  await tool.execute(
    "call",
    { command: "echo ok" },
    undefined,
    undefined,
    createStubExtensionToolContext(),
  );

  const rawArgs = await readFile(marker, "utf8");
  const args = rawArgs.split("\n");
  const userName = workerShellUserName(environment);
  assert.equal(args[args.indexOf("USER") + 1], userName);
  assert.equal(args[args.indexOf("LOGNAME") + 1], userName);
  assert.ok(args.includes("/run/klein/secrets.env"));
  assert.ok(rawArgs.includes(". /run/klein/secrets.env"));
  assert.ok(!args.some((argument) => argument.includes("secret-value")));
  assert.deepEqual(await readdir(resolve(environment.credentialsDirectory, "secret-runtime")), []);
});
