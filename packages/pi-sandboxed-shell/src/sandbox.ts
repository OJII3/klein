import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { constants as osConstants } from "node:os";
import { delimiter, dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { createBashTool, type BashOperations } from "@earendil-works/pi-coding-agent";

import { ShellCommandOutputLimitError, ShellCommandTimeoutError } from "./shell-command-error";
import type {
  BinaryResolver,
  SandboxEnvironment,
  ShellCommandOptions,
  ShellCommandResult,
  ShellLimits,
} from "./types";

/**
 * Security: Host paths the sandbox may read. Everything else, including the agent
 * directory and every other user's environment, stays outside the namespace.
 */
const SYSTEM_READ_ONLY_PATHS = [
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
  "/etc",
  "/nix/store",
  "/run/current-system",
] as const;

/** Why: Used when the host PATH has no usable entry inside the sandbox. */
const FALLBACK_PATH_ENTRIES = [
  "/usr/local/sbin",
  "/usr/local/bin",
  "/usr/sbin",
  "/usr/bin",
  "/sbin",
  "/bin",
] as const;

const SHELL_CANDIDATES = ["/bin/bash", "/usr/bin/bash", "/bin/sh"] as const;

/** Why: Files whose symlink targets may live outside the read-only system paths. */
const NETWORK_CONFIGURATION_FILES = ["/etc/hosts"] as const;

const RESOLV_CONF_PATH = "/etc/resolv.conf";
const SANDBOX_RESOLV_CONF_FILE = "resolv.conf";
const DEFAULT_DNS_SERVER = "1.1.1.1";
const MAX_DNS_HOSTS = 2;

export const DEFAULT_SHELL_COMMAND_TIMEOUT_SECONDS = 600;
const MAX_TIMEOUT_SECONDS = 3_600;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export const DEFAULT_SECRET_MOUNT_PATH = "/run/klein/secrets.env";
const SECRET_ENVIRONMENT_DIRECTORY = "secret-runtime";
const SECRET_ENVIRONMENT_FILE_MAX_AGE_MS = 60 * 60 * 1_000;

export const SHELL_COMMAND_MAX_OUTPUT_BYTES = 32 * 1024;

/**
 * Why: Loose per-process limits set inside the sandbox. They are backstops against
 * runaway commands, not a replacement for cgroup memory and disk quotas. The
 * hard limits keep a child from raising them again.
 */
const SHELL_ULIMITS = [
  "ulimit -H -c 0 2>/dev/null || true",
  "ulimit -S -c 0 2>/dev/null || true",
  "ulimit -H -f 2097152 2>/dev/null || true",
  "ulimit -S -f 2097152 2>/dev/null || true",
  "ulimit -H -n 8192 2>/dev/null || true",
  "ulimit -S -n 8192 2>/dev/null || true",
  "ulimit -H -u 2048 2>/dev/null || true",
  "ulimit -S -u 2048 2>/dev/null || true",
  "ulimit -H -v 8388608 2>/dev/null || true",
  "ulimit -S -v 8388608 2>/dev/null || true",
  "ulimit -H -t 3600 2>/dev/null || true",
  "ulimit -S -t 3600 2>/dev/null || true",
] as const;

function resolveExecutable(
  name: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  for (const directory of (environment.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = resolve(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Why: a PATH entry that is not executable is skipped for the next candidate.
    }
  }
  return undefined;
}

export function resolveBubblewrapBinary(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  return resolveExecutable("bwrap", environment);
}

export function resolvePastaBinary(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  return resolveExecutable("pasta", environment);
}

/**
 * Why: Keeps host PATH entries that also exist inside the sandbox. A per-user shell
 * therefore sees system tools and the Nix store, but not tools under the host
 * user's home or the repository.
 */
export function sandboxPathEntries(hostPath: string | undefined): string[] {
  const entries: string[] = [];
  for (const entry of (hostPath ?? "").split(delimiter)) {
    if (!entry) continue;
    let resolved: string;
    try {
      resolved = realpathSync(entry);
    } catch {
      continue;
    }
    if (!SYSTEM_READ_ONLY_PATHS.some((root) => isWithinRoot(resolved, root))) continue;
    entries.push(resolved);
  }
  for (const entry of FALLBACK_PATH_ENTRIES) {
    if (existsSync(entry)) entries.push(entry);
  }
  return [...new Set(entries)];
}

export interface SandboxDns {
  /** External: Address written to the sandbox's resolv.conf and intercepted by pasta. */
  readonly forward: string;
  /** Format: Host resolvers pasta forwards DNS queries to. */
  readonly hosts: readonly string[];
}

export interface SandboxShellOptions {
  /** Format: The sandbox's USER and LOGNAME values. Defaults to the environment's userId. */
  readonly userName?: string;
  /** Format: Destination path of the secret environment file inside the sandbox. */
  readonly secretMountPath?: string;
  readonly binaryResolver?: BinaryResolver;
  readonly resolveDns?: () => SandboxDns;
}

export interface BubblewrapBashOperationsOptions extends SandboxShellOptions {
  readonly limits?: ShellLimits;
  readonly secretEnvironment?: Readonly<Record<string, string>>;
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
}

export interface BuildBubblewrapArgumentsOptions extends SandboxShellOptions {
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly secretEnvironmentFile?: string;
}

export interface SandboxedBashToolOptions extends SandboxShellOptions {
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly limits?: ShellLimits;
  readonly secretEnvironment?: Readonly<Record<string, string>>;
}

export interface SandboxCommandOptions extends ShellCommandOptions, SandboxShellOptions {}

export function createSandboxedBashTool(
  environment: SandboxEnvironment,
  options: SandboxedBashToolOptions = {},
): ReturnType<typeof createBashTool> {
  return createBashTool(environment.workspaceDirectory, {
    operations: createBubblewrapBashOperations(environment, {
      hostEnvironment: options.hostEnvironment,
      limits: options.limits,
      secretEnvironment: options.secretEnvironment,
      userName: options.userName,
      secretMountPath: options.secretMountPath,
      binaryResolver: options.binaryResolver,
      resolveDns: options.resolveDns,
    }),
    /**
     * Security: The host passes the full process environment to the tool; none of it is
     * safe to expose. The sandbox gets its own variables below.
     */
    exposeSessionEnvironment: false,
  });
}

/**
 * Security: Runs a command for a worker and returns bounded output. Secret values
 * are passed through an owner-only file that is bind-mounted readonly into the
 * sandbox, so they never appear in process arguments or the workspace.
 */
export async function runSandboxedCommand(
  environment: SandboxEnvironment,
  command: string,
  options: SandboxCommandOptions = {},
  hostEnvironment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ShellCommandResult> {
  const chunks: Buffer[] = [];
  let collectedBytes = 0;
  let truncated = false;
  const operations = createBubblewrapBashOperations(environment, {
    limits: {
      defaultTimeoutSeconds: options.timeoutSeconds,
      maxOutputBytes: SHELL_COMMAND_MAX_OUTPUT_BYTES * 2,
    },
    secretEnvironment: options.secretEnvironment,
    hostEnvironment,
    userName: options.userName,
    secretMountPath: options.secretMountPath,
    binaryResolver: options.binaryResolver,
    resolveDns: options.resolveDns,
  });

  try {
    const { exitCode } = await operations.exec(command, environment.workspaceDirectory, {
      onData(data) {
        if (collectedBytes >= SHELL_COMMAND_MAX_OUTPUT_BYTES) {
          truncated = true;
          return;
        }
        const remaining = SHELL_COMMAND_MAX_OUTPUT_BYTES - collectedBytes;
        if (data.byteLength > remaining) {
          chunks.push(data.subarray(0, remaining));
          collectedBytes = SHELL_COMMAND_MAX_OUTPUT_BYTES;
          truncated = true;
          return;
        }
        chunks.push(data);
        collectedBytes += data.byteLength;
      },
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.timeoutSeconds !== undefined ? { timeout: options.timeoutSeconds } : {}),
    });
    return {
      output: Buffer.concat(chunks).toString("utf8"),
      exitCode,
      truncated,
    };
  } catch (error) {
    if (error instanceof ShellCommandOutputLimitError) {
      return {
        output: Buffer.concat(chunks).toString("utf8"),
        exitCode: null,
        truncated: true,
      };
    }
    throw error;
  }
}

/**
 * External: Picks DNS servers for the sandbox. systemd-resolved commonly exposes a
 * loopback stub, which is unreachable from pasta's netns, so loopback entries
 * are dropped in favour of the default gateway.
 */
export function resolveSandboxDns(
  read: (path: string) => string = (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  },
): SandboxDns {
  const nameservers = [
    ...parseNameservers(read("/run/systemd/resolve/resolv.conf")),
    ...parseNameservers(read(RESOLV_CONF_PATH)),
  ];
  const unique = [...new Set(nameservers)].slice(0, MAX_DNS_HOSTS);
  const gateway = parseDefaultIpv4Gateway(read("/proc/net/route"));
  const forward = gateway ?? unique[0] ?? DEFAULT_DNS_SERVER;
  const hosts = [...new Set([...unique, ...(gateway ? [gateway] : [])])].slice(0, MAX_DNS_HOSTS);

  return { forward, hosts: hosts.length > 0 ? hosts : [DEFAULT_DNS_SERVER] };
}

export function parseNameservers(content: string): string[] {
  const nameservers = content.split("\n").flatMap((line) => {
    const match = /^\s*nameserver\s+(\S+)/u.exec(line);
    return match?.[1] ? [match[1]] : [];
  });
  return [...new Set(nameservers.filter((address) => isRoutableNameserver(address)))];
}

function isRoutableNameserver(address: string): boolean {
  const lower = address.toLowerCase();
  return (
    lower !== "::1" &&
    lower !== "0.0.0.0" &&
    !lower.startsWith("127.") &&
    !lower.startsWith("::ffff:127.") &&
    !lower.startsWith("fe80:")
  );
}

export function parseDefaultIpv4Gateway(content: string): string | undefined {
  for (const line of content.split("\n").slice(1)) {
    const columns = line.trim().split(/\s+/u);
    if (columns.length < 3) continue;
    const destination = columns[1];
    const gateway = columns[2];
    if (destination !== "00000000" || gateway === undefined || gateway === "00000000") continue;
    const octets = gateway.match(/../gu);
    if (!octets || octets.length !== 4) continue;
    return octets
      .toReversed()
      .map((octet) => Number.parseInt(octet, 16))
      .join(".");
  }
  return undefined;
}

/**
 * Security: Runs each command in a pasta network namespace and a fresh bubblewrap
 * namespace. Pasta provides outbound NAT while keeping the host's loopback and
 * its local listeners out of reach. Filesystem access stays limited to the
 * user's workspace, home, and temporary directory.
 */
export function createBubblewrapBashOperations(
  environment: SandboxEnvironment,
  options: BubblewrapBashOperationsOptions = {},
): BashOperations {
  const hostEnvironment = options.hostEnvironment ?? process.env;
  const limits = options.limits ?? {};
  const resolveBinary = options.binaryResolver ?? resolveExecutable;
  const resolveDns = options.resolveDns ?? resolveSandboxDns;
  return {
    exec: async (command, _cwd, { onData, signal, timeout }) => {
      if (signal?.aborted) throw new Error("aborted");
      if (process.platform !== "linux") {
        throw new Error("Sandboxed shell commands require Linux with bubblewrap and pasta");
      }

      const bubblewrap = resolveBinary("bwrap", hostEnvironment);
      if (!bubblewrap) {
        throw new Error(
          "bubblewrap (bwrap) is required to run shell commands in a user environment",
        );
      }
      const pasta = resolveBinary("pasta", hostEnvironment);
      if (!pasta) {
        throw new Error("pasta (passt) is required to run shell commands in a user environment");
      }

      const effectiveTimeout =
        timeout ?? limits.defaultTimeoutSeconds ?? DEFAULT_SHELL_COMMAND_TIMEOUT_SECONDS;
      const timeoutMs = resolveTimeoutMs(effectiveTimeout);
      const dns = resolveDns();
      writeSandboxResolvConf(environment, dns);
      const maxOutputBytes = limits.maxOutputBytes ?? MAX_OUTPUT_BYTES;
      const secretFile = options.secretEnvironment
        ? writeSecretEnvironmentFile(environment, options.secretEnvironment)
        : undefined;

      try {
        const pastaArguments = buildPastaArguments(bubblewrap, environment, command, dns, {
          hostEnvironment,
          secretEnvironmentFile: secretFile,
          userName: options.userName,
          secretMountPath: options.secretMountPath,
        });
        /**
         * External: Keep the sandbox tied to the host process's lifetime even though
         * pasta sits between them; `--die-with-parent` alone only follows pasta.
         */
        const setpriv = resolveBinary("setpriv", hostEnvironment);
        const child = setpriv
          ? spawn(setpriv, ["--pdeathsig", "SIGKILL", "--", pasta, ...pastaArguments], {
              cwd: "/",
              env: { PATH: "/usr/bin:/bin" },
              detached: true,
              stdio: ["ignore", "pipe", "pipe"],
            })
          : spawn(pasta, pastaArguments, {
              cwd: "/",
              env: { PATH: "/usr/bin:/bin" },
              detached: true,
              stdio: ["ignore", "pipe", "pipe"],
            });

        let outputBytes = 0;
        let outputLimitExceeded = false;
        let timedOut = false;
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const kill = () => {
          if (child.pid) {
            try {
              process.kill(-child.pid, "SIGKILL");
            } catch {
              child.kill("SIGKILL");
            }
          }
        };
        const onAbort = () => kill();
        const handleData = (data: Buffer) => {
          if (outputLimitExceeded) return;
          outputBytes += data.byteLength;
          if (outputBytes > maxOutputBytes) {
            outputLimitExceeded = true;
            kill();
            return;
          }
          onData(data);
        };

        try {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            kill();
          }, timeoutMs);
          child.stdout?.on("data", handleData);
          child.stderr?.on("data", handleData);
          if (signal) {
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
          }

          const { exitCode, signalCode } = await waitForExit(child);
          if (signal?.aborted) throw new Error("aborted");
          if (outputLimitExceeded) {
            throw new ShellCommandOutputLimitError(maxOutputBytes);
          }
          if (timedOut) throw new ShellCommandTimeoutError(effectiveTimeout);
          const resolvedExitCode =
            exitCode ?? (signalCode ? 128 + (osConstants.signals[signalCode] ?? 0) : 1);
          return { exitCode: resolvedExitCode };
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
          signal?.removeEventListener("abort", onAbort);
        }
      } finally {
        if (secretFile) removeSecretEnvironmentFile(secretFile);
      }
    },
  };
}

export function buildPastaArguments(
  bubblewrap: string,
  environment: SandboxEnvironment,
  command: string,
  dns: SandboxDns,
  options: BuildBubblewrapArgumentsOptions = {},
): string[] {
  return [
    "-q",
    "-f",
    "--config-net",
    "--no-map-gw",
    "-t",
    "none",
    "-u",
    "none",
    "-T",
    "none",
    "-U",
    "none",
    ...dns.hosts.flatMap((host) => ["--dns-host", host]),
    "--dns-forward",
    dns.forward,
    "--",
    bubblewrap,
    ...buildBubblewrapArguments(environment, command, options),
  ];
}

export function buildBubblewrapArguments(
  environment: SandboxEnvironment,
  command: string,
  options: BuildBubblewrapArgumentsOptions = {},
): string[] {
  const hostEnvironment = options.hostEnvironment ?? process.env;
  const secretMountPath = options.secretMountPath ?? DEFAULT_SECRET_MOUNT_PATH;
  const userName = options.userName ?? environment.userId;
  const shell = SHELL_CANDIDATES.find((candidate) => existsSync(candidate)) ?? "/bin/sh";
  const variables = {
    ...userEnvironmentVariables(environment),
    PATH: [environment.binDirectory, ...sandboxPathEntries(hostEnvironment.PATH)].join(delimiter),
    LANG: hostEnvironment.LANG ?? "C.UTF-8",
    TERM: "dumb",
    USER: userName,
    LOGNAME: userName,
  };
  if (options.secretEnvironmentFile !== undefined && !isAbsolute(secretMountPath)) {
    throw new Error(`Secret mount path must be absolute: ${secretMountPath}`);
  }
  const secretEnvironmentArguments = options.secretEnvironmentFile
    ? [
        ...secretMountDirectories(secretMountPath).flatMap((directory) => ["--dir", directory]),
        "--ro-bind",
        options.secretEnvironmentFile,
        secretMountPath,
      ]
    : [];
  const secretEnvironmentSource = options.secretEnvironmentFile
    ? `set -a\n. ${quoteShellWord(secretMountPath)}\nset +a\n`
    : "";

  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-user-try",
    "--unshare-ipc",
    "--unshare-pid",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--cap-drop",
    "ALL",
    ...SYSTEM_READ_ONLY_PATHS.flatMap((path) =>
      existsSync(path) ? ["--ro-bind", path, path] : [],
    ),
    ...networkConfigurationArguments(environment),
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    ...secretEnvironmentArguments,
    // Security: Secrets and every other directory in the environment stay unmounted.
    "--bind",
    environment.workspaceDirectory,
    environment.workspaceDirectory,
    "--bind",
    environment.homeDirectory,
    environment.homeDirectory,
    "--bind",
    environment.temporaryDirectory,
    environment.temporaryDirectory,
    "--chdir",
    environment.workspaceDirectory,
    "--clearenv",
    ...Object.entries(variables).flatMap(([name, value]) => ["--setenv", name, value]),
    shell,
    "-c",
    `${SHELL_ULIMITS.join("\n")}\n${secretEnvironmentSource}${command}`,
  ];
}

function userEnvironmentVariables(
  environment: SandboxEnvironment,
): Readonly<Record<string, string>> {
  const home = environment.homeDirectory;
  return {
    HOME: home,
    XDG_CONFIG_HOME: resolve(home, ".config"),
    XDG_CACHE_HOME: resolve(home, ".cache"),
    XDG_DATA_HOME: resolve(home, ".local", "share"),
    XDG_STATE_HOME: resolve(home, ".local", "state"),
    TMPDIR: environment.temporaryDirectory,
  };
}

function secretMountDirectories(mountPath: string): string[] {
  const directories: string[] = [];
  let current = dirname(mountPath);
  while (current !== "/" && current !== "." && current !== "") {
    directories.unshift(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return directories;
}

function quoteShellWord(value: string): string {
  return /^[A-Za-z0-9_./-]+$/u.test(value) ? value : quoteShellValue(value);
}

function writeSandboxResolvConf(environment: SandboxEnvironment, dns: SandboxDns): void {
  const path = resolve(environment.credentialsDirectory, SANDBOX_RESOLV_CONF_FILE);
  writeFileSync(path, `nameserver ${dns.forward}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function writeSecretEnvironmentFile(
  environment: SandboxEnvironment,
  variables: Readonly<Record<string, string>>,
): string | undefined {
  const entries = Object.entries(variables);
  if (entries.length === 0) return undefined;
  for (const [name, value] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
      throw new Error(`Invalid secret environment name: ${name}`);
    }
    if (value.includes("\u0000")) {
      throw new Error(`Secret value for ${name} contains a NUL byte`);
    }
  }

  /**
   * Security: The file lives in the credentials directory, which is otherwise not
   * mounted. Only this one file is bound into the command's namespace.
   */
  const directory = resolve(environment.credentialsDirectory, SECRET_ENVIRONMENT_DIRECTORY);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  sweepStaleSecretEnvironmentFiles(directory);

  const path = resolve(directory, `${randomUUID()}.env`);
  const content = entries
    .map(([name, value]) => `export ${name}=${quoteShellValue(value)}`)
    .join("\n");
  writeFileSync(path, `${content}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

function removeSecretEnvironmentFile(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // Why: the file is owner-only and short-lived, so a failed cleanup is not fatal.
  }
}

function sweepStaleSecretEnvironmentFiles(directory: string, now = Date.now()): void {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".env")) continue;
    const path = resolve(directory, entry.name);
    try {
      if (now - statSync(path).mtimeMs >= SECRET_ENVIRONMENT_FILE_MAX_AGE_MS) {
        unlinkSync(path);
      }
    } catch {
      // Why: a concurrent run may have removed it already.
    }
  }
}

function quoteShellValue(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function networkConfigurationArguments(environment: SandboxEnvironment): string[] {
  const argumentsForFiles = NETWORK_CONFIGURATION_FILES.flatMap((file) => {
    if (!existsSync(file)) return [];
    const target = realpathSync(file);
    if (SYSTEM_READ_ONLY_PATHS.some((root) => isWithinRoot(target, root))) return [];
    return ["--ro-bind", target, target];
  });
  const sandboxResolvConf = resolve(environment.credentialsDirectory, SANDBOX_RESOLV_CONF_FILE);
  if (existsSync(sandboxResolvConf) && existsSync(RESOLV_CONF_PATH)) {
    return [...argumentsForFiles, "--ro-bind", sandboxResolvConf, realpathSync(RESOLV_CONF_PATH)];
  }
  return [...argumentsForFiles, ...hostResolvConfArguments()];
}

function hostResolvConfArguments(): string[] {
  if (!existsSync(RESOLV_CONF_PATH)) return [];
  const target = realpathSync(RESOLV_CONF_PATH);
  if (SYSTEM_READ_ONLY_PATHS.some((root) => isWithinRoot(target, root))) return [];
  return ["--ro-bind", target, target];
}

function resolveTimeoutMs(timeout: number): number {
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error("Invalid timeout: must be a finite number of seconds");
  }
  if (timeout > MAX_TIMEOUT_SECONDS) {
    throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS} seconds`);
  }
  return timeout * 1000;
}

function isWithinRoot(path: string, root: string): boolean {
  const relativePath = relative(root, resolve(path));
  return (
    relativePath === "" ||
    (!relativePath.startsWith(`..${sep}`) && relativePath !== ".." && !isAbsolute(relativePath))
  );
}

function waitForExit(
  child: ReturnType<typeof spawn>,
): Promise<{ exitCode: number | null; signalCode: NodeJS.Signals | null }> {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.once("close", (exitCode, signalCode) => {
      if (settled) return;
      settled = true;
      resolvePromise({ exitCode, signalCode });
    });
  });
}
