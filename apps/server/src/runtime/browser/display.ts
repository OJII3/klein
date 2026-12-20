import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { connect } from "node:net";
import { dirname, resolve } from "node:path";

const DISPLAY_NUMBER = 98;
const SCREEN_SIZE = "1400x1000x24";
const SOCKET_TIMEOUT_MS = 15_000;
const SOCKET_POLL_INTERVAL_MS = 50;
const SOCKET_PROBE_TIMEOUT_MS = 1_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const X11_SOCKET_DIRECTORY = "/tmp/.X11-unix";
const RUNTIME_DIRECTORY = ".runtime";
const LOG_FILE_NAME = "browser-display.log";

export interface BrowserDisplay {
  readonly display: string;
}

export type SpawnXvfb = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess;

export interface BrowserDisplayOptions {
  readonly configuredDisplay?: string;
  readonly socketDirectory?: string;
  readonly firstDisplayNumber?: number;
  readonly logFile?: string;
  readonly socketTimeoutMs?: number;
  readonly socketPollIntervalMs?: number;
  readonly socketProbeTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly spawnXvfb?: SpawnXvfb;
}

export class BrowserDisplayManager {
  #pendingDisplay: Promise<BrowserDisplay> | undefined;
  #activeChild: ChildProcess | undefined;
  #shutdownTimeoutMs = SHUTDOWN_TIMEOUT_MS;
  #closed = false;

  ensure(options: BrowserDisplayOptions = {}): Promise<BrowserDisplay> {
    if (this.#closed) {
      return Promise.reject(new Error("The browser display manager has been shut down."));
    }
    this.#pendingDisplay ??= this.start(options).catch((error: unknown) => {
      this.#pendingDisplay = undefined;
      throw error;
    });
    return this.#pendingDisplay;
  }

  async start(options: BrowserDisplayOptions = {}): Promise<BrowserDisplay> {
    this.#assertOpen();
    const socketDirectory = options.socketDirectory ?? X11_SOCKET_DIRECTORY;
    const configuredDisplay = options.configuredDisplay;
    const configuredSocket = configuredDisplay
      ? displaySocketPath(configuredDisplay, socketDirectory)
      : undefined;
    if (
      configuredDisplay &&
      configuredSocket &&
      (await isDisplaySocketLive(configuredSocket, options.socketProbeTimeoutMs))
    ) {
      this.#assertOpen();
      return { display: configuredDisplay };
    }

    const firstDisplayNumber = options.firstDisplayNumber ?? DISPLAY_NUMBER;
    for (let number = firstDisplayNumber; number < firstDisplayNumber + 1_000; number += 1) {
      this.#assertOpen();
      const display = `:${number}`;
      const socketPath = `${socketDirectory}/X${number}`;
      if (existsSync(socketPath)) continue;
      await this.#startXvfb(display, socketPath, options);
      return { display };
    }
    throw new Error(
      `No free X display between :${firstDisplayNumber} and :${firstDisplayNumber + 999}.`,
    );
  }

  async #startXvfb(
    display: string,
    socketPath: string,
    options: BrowserDisplayOptions,
  ): Promise<void> {
    const logFile = options.logFile ?? resolve(process.cwd(), RUNTIME_DIRECTORY, LOG_FILE_NAME);
    mkdirSync(dirname(logFile), { recursive: true });
    const logDescriptor = openSync(logFile, "a");
    const spawnXvfb: SpawnXvfb = options.spawnXvfb ?? spawn;
    // Why: Keep Xvfb attached to Klein's process instead of detaching it, and reclaim it on exit if shutdown is skipped.
    const child = spawnXvfb("Xvfb", [display, "-screen", "0", SCREEN_SIZE, "-nolisten", "tcp"], {
      stdio: ["ignore", logDescriptor, logDescriptor],
    });
    closeSync(logDescriptor);
    this.#shutdownTimeoutMs = options.shutdownTimeoutMs ?? SHUTDOWN_TIMEOUT_MS;
    this.#activeChild = child;
    const killOnExit = () => {
      if (isChildExited(child)) return;
      try {
        child.kill("SIGKILL");
      } catch {
        // Why: The child may already be gone during process teardown.
      }
    };
    const clearProcessExit = () => {
      process.off("exit", killOnExit);
      child.off("exit", clearProcessExit);
      child.off("error", clearProcessExit);
    };
    process.once("exit", killOnExit);
    child.once("exit", clearProcessExit);
    child.once("error", clearProcessExit);
    child.unref();
    child.once("exit", () => {
      if (this.#activeChild !== child) return;
      this.#activeChild = undefined;
      this.#pendingDisplay = undefined;
    });

    try {
      await waitForSocket(child, socketPath, logFile, display, options);
    } catch (error) {
      await stopChildProcess(child, this.#shutdownTimeoutMs);
      if (this.#activeChild === child) this.#activeChild = undefined;
      this.#pendingDisplay = undefined;
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.#closed = true;
    const pendingDisplay = this.#pendingDisplay;
    this.#pendingDisplay = undefined;
    const child = this.#activeChild;
    this.#activeChild = undefined;
    if (child) {
      await stopChildProcess(child, this.#shutdownTimeoutMs);
    }
    if (pendingDisplay) {
      await pendingDisplay.catch(() => undefined);
    }
  }

  #assertOpen(): void {
    if (this.#closed) {
      throw new Error("The browser display manager has been shut down.");
    }
  }
}

// Why: Retained as the default for callers that do not inject a manager; the application bootstrap owns its own instance and shuts it down.
export const sharedBrowserDisplayManager = new BrowserDisplayManager();

export function displaySocketPath(
  display: string,
  socketDirectory: string = X11_SOCKET_DIRECTORY,
): string | undefined {
  const match = /^:(\d+)(?:\.\d+)?$/u.exec(display);
  if (!match) return undefined;
  return `${socketDirectory}/X${match[1]}`;
}

export function isDisplaySocketLive(
  socketPath: string,
  timeoutMs: number = SOCKET_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolvePromise) => {
    let settled = false;
    const socket = connect({ path: socketPath });
    const finish = (live: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.destroy();
      resolvePromise(live);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function waitForSocket(
  child: ChildProcess,
  socketPath: string,
  logFile: string,
  display: string,
  options: BrowserDisplayOptions,
): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const cleanup = () => {
      clearInterval(poll);
      clearTimeout(timeout);
      child.removeListener("exit", onExit);
      child.removeListener("error", onError);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolvePromise();
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(new Error(message));
    };
    const probe = async (failure?: () => string) => {
      if (settled) return;
      if (await isDisplaySocketLive(socketPath, options.socketProbeTimeoutMs)) succeed();
      else if (failure) fail(failure());
    };
    const poll = setInterval(() => {
      void probe();
    }, options.socketPollIntervalMs ?? SOCKET_POLL_INTERVAL_MS);
    const timeoutMs = options.socketTimeoutMs ?? SOCKET_TIMEOUT_MS;
    const timeout = setTimeout(() => {
      void probe(() => `Xvfb did not create ${socketPath} within ${timeoutMs}ms. See ${logFile}.`);
    }, timeoutMs);
    const onExit = (code: number | null) => {
      void probe(
        () =>
          `Xvfb exited with code ${code ?? "unknown"} before display ${display}. See ${logFile}.`,
      );
    };
    const onError = (error: NodeJS.ErrnoException) => {
      fail(
        error.code === "ENOENT"
          ? `Xvfb is not installed, so display ${display} cannot start. Install Xvfb and retry. See ${logFile}.`
          : `Could not start Xvfb for display ${display}: ${error.message}`,
      );
    };

    child.once("exit", onExit);
    child.once("error", onError);
    void probe();
  });
}

function isChildExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null || child.pid === undefined;
}

function waitForChildExit(child: ChildProcess): Promise<void> {
  if (isChildExited(child)) return Promise.resolve();
  return new Promise((resolvePromise) => {
    child.once("exit", () => resolvePromise());
  });
}

async function stopChildProcess(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (isChildExited(child)) return;
  const exit = waitForChildExit(child);
  try {
    if (!child.kill("SIGTERM")) return;
  } catch {
    return;
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolvePromise) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolvePromise();
    }, timeoutMs);
  });
  await Promise.race([exit, timeout]);
  if (timer) clearTimeout(timer);
  if (timedOut && !isChildExited(child)) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Why: The child may exit between the timeout and the kill signal.
    }
    await exit;
  }
}
