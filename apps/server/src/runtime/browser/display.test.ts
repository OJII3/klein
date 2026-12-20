import assert from "node:assert/strict";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../testing/temp-dir";
import {
  BrowserDisplayManager,
  displaySocketPath,
  isDisplaySocketLive,
  type SpawnXvfb,
} from "./display";

test("maps a local X display to its Unix socket", () => {
  assert.equal(displaySocketPath(":98"), "/tmp/.X11-unix/X98");
  assert.equal(displaySocketPath(":99.0"), "/tmp/.X11-unix/X99");
  assert.equal(displaySocketPath(":99.0", "/tmp/fake"), "/tmp/fake/X99");
});

test("ignores displays that are not local X sockets", () => {
  assert.equal(displaySocketPath("localhost:10.0"), undefined);
  assert.equal(displaySocketPath("wayland-0"), undefined);
  assert.equal(displaySocketPath(""), undefined);
});

test("proves a display socket is live only when it accepts connections", async () => {
  await using temp = await createTempDir("klein-display-socket-");
  const socketPath = join(temp.path, "X99");
  writeFileSync(socketPath, "");
  assert.equal(await isDisplaySocketLive(socketPath, 200), false);
  assert.equal(await isDisplaySocketLive(join(temp.path, "missing"), 200), false);

  const liveSocketPath = join(temp.path, "X100");
  const server = createServer();
  await listen(server, liveSocketPath);
  try {
    assert.equal(await isDisplaySocketLive(liveSocketPath, 1_000), true);
  } finally {
    await close(server);
  }
});

test("skips a stale socket and provisions the next free display number", async () => {
  await using temp = await createTempDir("klein-display-stale-");
  const socketDirectory = join(temp.path, ".X11-unix");
  mkdirSync(socketDirectory);
  const staleSocket = join(socketDirectory, "X98");
  writeFileSync(staleSocket, "");

  const children: ChildProcess[] = [];
  const servers: Server[] = [];
  const spawnArguments: string[][] = [];
  const display = await new BrowserDisplayManager().start({
    socketDirectory,
    firstDisplayNumber: 98,
    logFile: join(temp.path, "browser-display.log"),
    socketTimeoutMs: 5_000,
    socketPollIntervalMs: 10,
    socketProbeTimeoutMs: 200,
    spawnXvfb: createFakeSpawn(socketDirectory, children, servers, spawnArguments),
  });

  try {
    assert.equal(display.display, ":99");
    assert.equal(existsSync(staleSocket), true);
    assert.deepEqual(spawnArguments[0]?.[0], ":99");
  } finally {
    await stopChildren(children);
    await Promise.all(servers.map((server) => close(server)));
  }
});

test("uses a live configured display without spawning Xvfb", async () => {
  await using temp = await createTempDir("klein-display-configured-");
  const socketDirectory = join(temp.path, ".X11-unix");
  mkdirSync(socketDirectory);
  const server = createServer();
  await listen(server, join(socketDirectory, "X42"));
  let spawnCalls = 0;

  const manager = new BrowserDisplayManager();
  try {
    const display = await manager.ensure({
      configuredDisplay: ":42",
      socketDirectory,
      spawnXvfb: () => {
        spawnCalls += 1;
        throw new Error("should not spawn Xvfb for a live configured display");
      },
    });
    assert.equal(display.display, ":42");
    assert.equal(spawnCalls, 0);
  } finally {
    await manager.shutdown();
    await close(server);
  }
});

test("shuts down its Xvfb child and refuses further display provisioning", async () => {
  await using temp = await createTempDir("klein-display-shutdown-");
  const socketDirectory = join(temp.path, ".X11-unix");
  mkdirSync(socketDirectory);
  const children: ChildProcess[] = [];
  const servers: Server[] = [];
  const spawnArguments: string[][] = [];
  const options = {
    socketDirectory,
    firstDisplayNumber: 300,
    logFile: join(temp.path, "browser-display.log"),
    socketTimeoutMs: 5_000,
    socketPollIntervalMs: 10,
    socketProbeTimeoutMs: 200,
    shutdownTimeoutMs: 500,
    spawnXvfb: createFakeSpawn(socketDirectory, children, servers, spawnArguments),
  };
  const manager = new BrowserDisplayManager();

  try {
    const display = await manager.ensure(options);
    assert.equal(display.display, ":300");
    const child = children[0];
    assert.ok(child);
    assert.equal(child.exitCode, null);

    await manager.shutdown();
    await manager.shutdown();
    await waitForExit(child);
    assert.equal(child.exitCode !== null || child.signalCode !== null, true);
    await assert.rejects(manager.ensure(options), /shut down/u);
  } finally {
    await stopChildren(children);
    await Promise.all(servers.map((server) => close(server)));
  }
});

test("reclaims a spawned Xvfb when display startup fails", async () => {
  await using temp = await createTempDir("klein-display-startup-failure-");
  const socketDirectory = join(temp.path, ".X11-unix");
  mkdirSync(socketDirectory);
  const children: ChildProcess[] = [];
  const manager = new BrowserDisplayManager();

  try {
    await assert.rejects(
      manager.ensure({
        socketDirectory,
        firstDisplayNumber: 400,
        logFile: join(temp.path, "browser-display.log"),
        socketTimeoutMs: 50,
        socketPollIntervalMs: 10,
        socketProbeTimeoutMs: 10,
        shutdownTimeoutMs: 500,
        spawnXvfb: () => {
          const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
            stdio: "ignore",
          });
          children.push(child);
          return child;
        },
      }),
      /did not create/u,
    );
    const child = children[0];
    assert.ok(child);
    await waitForExit(child);
    assert.equal(child.exitCode !== null || child.signalCode !== null, true);
  } finally {
    await stopChildren(children);
    await manager.shutdown();
  }
});

test("drops the memoized display when its Xvfb process exits", async () => {
  await using temp = await createTempDir("klein-display-memo-");
  const socketDirectory = join(temp.path, ".X11-unix");
  mkdirSync(socketDirectory);

  const children: ChildProcess[] = [];
  const servers: Server[] = [];
  const spawnArguments: string[][] = [];
  const options = {
    socketDirectory,
    firstDisplayNumber: 200,
    logFile: join(temp.path, "browser-display.log"),
    socketTimeoutMs: 5_000,
    socketPollIntervalMs: 10,
    socketProbeTimeoutMs: 200,
    spawnXvfb: createFakeSpawn(socketDirectory, children, servers, spawnArguments),
  };

  const manager = new BrowserDisplayManager();
  assert.equal((await manager.ensure(options)).display, ":200");
  const firstChild = children[0];
  assert.ok(firstChild);
  firstChild.kill("SIGKILL");
  await waitForExit(firstChild);
  assert.equal((await manager.ensure(options)).display, ":201");

  try {
    assert.deepEqual(
      spawnArguments.map((argumentsForDisplay) => argumentsForDisplay[0]),
      [":200", ":201"],
    );
  } finally {
    await manager.shutdown();
    await stopChildren(children);
    await Promise.all(servers.map((server) => close(server)));
  }
});

function createFakeSpawn(
  socketDirectory: string,
  children: ChildProcess[],
  servers: Server[],
  spawnArguments: string[][],
): SpawnXvfb {
  return (_command: string, args: readonly string[], _options: SpawnOptions) => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    children.push(child);
    spawnArguments.push([...args]);
    const display = /^:(\d+)$/u.exec(args[0] ?? "")?.[1];
    const server = createServer();
    servers.push(server);
    void listen(server, join(socketDirectory, `X${display}`));
    return child;
  };
}

function listen(server: Server, path: string): Promise<void> {
  return new Promise((resolvePromise) => {
    server.listen(path, () => resolvePromise());
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise());
  });
}

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolvePromise) => {
    child.once("exit", () => resolvePromise());
  });
}

async function stopChildren(children: readonly ChildProcess[]): Promise<void> {
  await Promise.all(
    children
      .filter((child) => child.exitCode === null && child.signalCode === null)
      .map((child) => {
        child.kill("SIGKILL");
        return waitForExit(child);
      }),
  );
}
