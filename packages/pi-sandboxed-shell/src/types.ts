export interface SandboxEnvironment {
  readonly userId: string;
  readonly rootDirectory: string;
  readonly workspaceDirectory: string;
  readonly homeDirectory: string;
  /** Why: User-installed executables. The sandbox puts this first on `PATH`. */
  readonly binDirectory: string;
  readonly credentialsDirectory: string;
  readonly temporaryDirectory: string;
}

export interface ShellLimits {
  readonly defaultTimeoutSeconds?: number;
  readonly maxOutputBytes?: number;
}

export interface ShellCommandOptions {
  readonly timeoutSeconds?: number;
  readonly signal?: AbortSignal;
  /** Security: Values are exported only to this command, never written to the workspace. */
  readonly secretEnvironment?: Readonly<Record<string, string>>;
}

export interface ShellCommandResult {
  readonly output: string;
  readonly exitCode: number | null;
  readonly truncated: boolean;
}

export interface HostWorkerBashShell {
  readonly kind: "host";
  readonly homeDirectory: string;
}

export interface SandboxedWorkerBashShell {
  readonly kind: "sandbox";
  readonly environment: SandboxEnvironment;
}

export type WorkerBashShell = HostWorkerBashShell | SandboxedWorkerBashShell;

export type BinaryResolver = (
  name: string,
  environment: Readonly<Record<string, string | undefined>>,
) => string | undefined;
