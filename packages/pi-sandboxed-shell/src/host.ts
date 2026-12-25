import { userInfo } from "node:os";
import { delimiter, resolve } from "node:path";

import {
  createBashTool,
  createLocalBashOperations,
  type BashSpawnContext,
} from "@earendil-works/pi-coding-agent";

import { ShellCommandTimeoutError } from "./shell-command-error";
import { DEFAULT_SHELL_COMMAND_TIMEOUT_SECONDS, SHELL_COMMAND_MAX_OUTPUT_BYTES } from "./sandbox";
import type { ShellCommandOptions, ShellCommandResult } from "./types";

/**
 * Security: Host variables that are safe to hand to a host shell. Anything else, in
 * particular the host process's own tokens and configuration paths, stays out.
 */
export const DEFAULT_HOST_ENVIRONMENT_VARIABLES = [
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TMPDIR",
  "XDG_RUNTIME_DIR",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "SSH_AUTH_SOCK",
  "SSH_AGENT_PID",
  "DBUS_SESSION_BUS_ADDRESS",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "NIX_REMOTE",
  "NIX_PATH",
  "NIX_PROFILES",
  "NIX_SSL_CERT_FILE",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
] as const;

export const DEFAULT_PI_SESSION_ENVIRONMENT_VARIABLES = [
  "PI_SESSION_ID",
  "PI_SESSION_FILE",
  "PI_PROVIDER",
  "PI_MODEL",
  "PI_REASONING_LEVEL",
] as const;

const FALLBACK_SHELL_PATH = "/usr/local/bin:/usr/bin:/bin";

export interface HostShellEnvironmentOptions {
  readonly hostEnvironmentVariables?: readonly string[];
  readonly piSessionEnvironmentVariables?: readonly string[];
  /** Security: Values are exported only to this command, never written to the workspace. */
  readonly secretEnvironment?: Readonly<Record<string, string>>;
  readonly workerEnvironment?: Readonly<Record<string, string>>;
}

export interface HostBashToolOptions {
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly hostEnvironmentVariables?: readonly string[];
  readonly piSessionEnvironmentVariables?: readonly string[];
  readonly workerEnvironment?: Readonly<Record<string, string>>;
  /** Security: Values are exported to every command in this shell; pass only per-session secrets. */
  readonly secretEnvironment?: Readonly<Record<string, string>>;
}

export interface HostCommandOptions extends ShellCommandOptions {
  readonly hostEnvironmentVariables?: readonly string[];
  readonly piSessionEnvironmentVariables?: readonly string[];
  readonly workerEnvironment?: Readonly<Record<string, string>>;
}

/**
 * Security: Builds the environment for a host shell. Only an allowlist of host
 * variables reaches the shell, and `HOME` always points at the host home.
 */
export function hostShellEnvironment(
  environment: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
  options: HostShellEnvironmentOptions = {},
): NodeJS.ProcessEnv {
  const hostEnvironmentVariables =
    options.hostEnvironmentVariables ?? DEFAULT_HOST_ENVIRONMENT_VARIABLES;
  const piSessionEnvironmentVariables =
    options.piSessionEnvironmentVariables ?? DEFAULT_PI_SESSION_ENVIRONMENT_VARIABLES;
  const result: NodeJS.ProcessEnv = {};
  for (const name of [...hostEnvironmentVariables, ...piSessionEnvironmentVariables]) {
    const value = environment[name];
    if (value !== undefined) result[name] = value;
  }

  const user = environment.USER || environment.LOGNAME || userInfo().username;
  result.HOME = homeDirectory;
  result.USER = user;
  result.LOGNAME = user;
  result.LANG = environment.LANG ?? "C.UTF-8";
  result.TERM = environment.TERM ?? "dumb";
  result.PATH = hostShellPath(environment.PATH, homeDirectory);

  const workerEnvironment = options.workerEnvironment ?? {};
  const secretEnvironment = options.secretEnvironment ?? {};
  /**
   * Security: Secret aliases must not replace PATH, HOME, or another variable the shell
   * already defines, so reject conflicting aliases before applying them last.
   */
  for (const name of Object.keys(secretEnvironment)) {
    if (Object.hasOwn(result, name) || Object.hasOwn(workerEnvironment, name)) {
      throw new Error(
        `Secret environment variable ${name} conflicts with a reserved shell variable; use a different secret alias.`,
      );
    }
  }
  return {
    ...result,
    ...workerEnvironment,
    ...secretEnvironment,
  };
}

export function createHostBashTool(
  homeDirectory: string,
  options: HostBashToolOptions = {},
): ReturnType<typeof createBashTool> {
  const hostEnvironment = options.hostEnvironment ?? process.env;
  const piSessionEnvironmentVariables =
    options.piSessionEnvironmentVariables ?? DEFAULT_PI_SESSION_ENVIRONMENT_VARIABLES;
  return createBashTool(homeDirectory, {
    spawnHook: (context: BashSpawnContext) => ({
      ...context,
      /**
       * Why: context.env carries the PI_SESSION_* values the tool added; rebuilding
       * from the injected host environment would drop them.
       */
      env: hostShellEnvironment(
        hostShellBaseEnvironment(hostEnvironment, context.env, piSessionEnvironmentVariables),
        homeDirectory,
        {
          hostEnvironmentVariables: options.hostEnvironmentVariables,
          piSessionEnvironmentVariables: options.piSessionEnvironmentVariables,
          workerEnvironment: options.workerEnvironment,
          secretEnvironment: options.secretEnvironment,
        },
      ),
    }),
  });
}

function hostShellBaseEnvironment(
  hostEnvironment: Readonly<Record<string, string | undefined>>,
  contextEnvironment: NodeJS.ProcessEnv,
  piSessionEnvironmentVariables: readonly string[],
): Readonly<Record<string, string | undefined>> {
  const result: Record<string, string | undefined> = { ...hostEnvironment };
  for (const name of piSessionEnvironmentVariables) {
    const value = contextEnvironment[name];
    if (value !== undefined) result[name] = value;
  }
  return result;
}

function hostShellPath(path: string | undefined, homeDirectory: string): string {
  const localBin = resolve(homeDirectory, ".local", "bin");
  const entries = (path ? path : FALLBACK_SHELL_PATH).split(delimiter).filter(Boolean);
  return entries.includes(localBin)
    ? entries.join(delimiter)
    : [localBin, ...entries].join(delimiter);
}

/**
 * Why: Runs a command directly on the host with bounded output. Hitting the output
 * cap aborts the command so its process tree does not keep running.
 */
export async function runHostCommand(
  homeDirectory: string,
  command: string,
  options: HostCommandOptions = {},
  hostEnvironment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ShellCommandResult> {
  const chunks: Buffer[] = [];
  let collectedBytes = 0;
  let truncated = false;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeoutSeconds = options.timeoutSeconds ?? DEFAULT_SHELL_COMMAND_TIMEOUT_SECONDS;
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", abort, { once: true });
  }

  try {
    const { exitCode } = await createLocalBashOperations().exec(command, homeDirectory, {
      onData(data) {
        if (truncated) return;
        const remaining = SHELL_COMMAND_MAX_OUTPUT_BYTES - collectedBytes;
        if (data.byteLength > remaining) {
          chunks.push(data.subarray(0, remaining));
          collectedBytes = SHELL_COMMAND_MAX_OUTPUT_BYTES;
          truncated = true;
          controller.abort();
          return;
        }
        chunks.push(data);
        collectedBytes += data.byteLength;
      },
      signal: controller.signal,
      timeout: timeoutSeconds,
      env: hostShellEnvironment(hostEnvironment, homeDirectory, {
        secretEnvironment: options.secretEnvironment,
        workerEnvironment: options.workerEnvironment,
        hostEnvironmentVariables: options.hostEnvironmentVariables,
        piSessionEnvironmentVariables: options.piSessionEnvironmentVariables,
      }),
    });
    return {
      output: Buffer.concat(chunks).toString("utf8"),
      exitCode: truncated ? null : exitCode,
      truncated,
    };
  } catch (error) {
    if (!truncated) {
      // External: Pi's local bash reports a timeout as a plain Error carrying only `timeout:<seconds>`.
      if (error instanceof Error && error.message.startsWith("timeout:")) {
        throw new ShellCommandTimeoutError(timeoutSeconds);
      }
      throw error;
    }
    return {
      output: Buffer.concat(chunks).toString("utf8"),
      exitCode: null,
      truncated: true,
    };
  } finally {
    options.signal?.removeEventListener("abort", abort);
  }
}
