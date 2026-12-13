export type ShellCommandErrorCode = "timeout" | "output_limit_exceeded";

export class ShellCommandTimeoutError extends Error {
  readonly code: ShellCommandErrorCode = "timeout";

  constructor(readonly timeoutSeconds: number) {
    super(`timeout:${timeoutSeconds}`);
    this.name = "ShellCommandTimeoutError";
  }
}

export class ShellCommandOutputLimitError extends Error {
  readonly code: ShellCommandErrorCode = "output_limit_exceeded";

  constructor(readonly maxOutputBytes: number) {
    super(`output limit exceeded: ${maxOutputBytes} bytes`);
    this.name = "ShellCommandOutputLimitError";
  }
}
