import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DISPLAY_NUMBER = 98;
const SCREEN_SIZE = "1400x1000x24";
const SOCKET_TIMEOUT_MS = 15_000;
const SOCKET_POLL_INTERVAL_MS = 50;
const X11_SOCKET_DIRECTORY = "/tmp/.X11-unix";
const RUNTIME_DIRECTORY = ".runtime";
const LOG_FILE_NAME = "browser-display.log";

export interface BrowserDisplay {
  readonly display: string;
}

let pendingDisplay: Promise<BrowserDisplay> | undefined;

export function ensureBrowserDisplay(): Promise<BrowserDisplay> {
  pendingDisplay ??= startBrowserDisplay().catch((error: unknown) => {
    pendingDisplay = undefined;
    throw error;
  });
  return pendingDisplay;
}

export function displaySocketPath(display: string): string | undefined {
  const match = /^:(\d+)(?:\.\d+)?$/u.exec(display);
  if (!match) return undefined;
  return `${X11_SOCKET_DIRECTORY}/X${match[1]}`;
}

async function startBrowserDisplay(): Promise<BrowserDisplay> {
  const configuredDisplay = process.env.DISPLAY;
  const configuredSocket = configuredDisplay ? displaySocketPath(configuredDisplay) : undefined;
  if (configuredDisplay && configuredSocket && existsSync(configuredSocket)) {
    return { display: configuredDisplay };
  }

  const display = `:${DISPLAY_NUMBER}`;
  const socketPath = `${X11_SOCKET_DIRECTORY}/X${DISPLAY_NUMBER}`;
  if (existsSync(socketPath)) return { display };

  const logFile = resolve(process.cwd(), RUNTIME_DIRECTORY, LOG_FILE_NAME);
  mkdirSync(dirname(logFile), { recursive: true });
  const logDescriptor = openSync(logFile, "a");
  const child = spawn("Xvfb", [display, "-screen", "0", SCREEN_SIZE, "-nolisten", "tcp"], {
    detached: true,
    stdio: ["ignore", logDescriptor, logDescriptor],
  });
  closeSync(logDescriptor);
  child.unref();

  await waitForSocket(child, socketPath, logFile, display);
  return { display };
}

function waitForSocket(
  child: ChildProcess,
  socketPath: string,
  logFile: string,
  display: string,
): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const poll = setInterval(() => {
      if (existsSync(socketPath)) succeed();
    }, SOCKET_POLL_INTERVAL_MS);
    const timeout = setTimeout(() => {
      if (existsSync(socketPath)) succeed();
      else fail(`Xvfb did not create ${socketPath} within ${SOCKET_TIMEOUT_MS}ms. See ${logFile}.`);
    }, SOCKET_TIMEOUT_MS);

    const cleanup = () => {
      clearInterval(poll);
      clearTimeout(timeout);
      child.removeListener("exit", onExit);
      child.removeListener("error", onError);
    };
    const succeed = () => {
      cleanup();
      resolvePromise();
    };
    const fail = (message: string) => {
      cleanup();
      rejectPromise(new Error(message));
    };
    const onExit = (code: number | null) => {
      if (existsSync(socketPath)) succeed();
      else
        fail(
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
  });
}
