import type { Logger } from "pino";

import {
  AUTH_VERIFY_TIMEOUT_SECONDS,
  summarizeAuthVerifyOutput,
  type AuthRequest,
  type AuthVerification,
} from "../domain/auth-request";

export interface WorkerCommandResult {
  readonly exitCode: number | null;
  readonly output: string;
  readonly timedOut?: boolean;
}

export type WorkerCommandRunner = (
  command: string,
  options: { readonly timeoutSeconds: number },
) => Promise<WorkerCommandResult>;

export interface AuthRequestVerifierDependencies {
  readonly getWorkerCommandRunner: (workerId: string) => WorkerCommandRunner | undefined;
  readonly logger?: Logger;
}

export function createAuthRequestVerifier(
  dependencies: AuthRequestVerifierDependencies,
): (request: AuthRequest) => Promise<AuthVerification> {
  return async (request) => {
    if (request.verify === undefined) return { kind: "not-configured" };
    const runCommand = dependencies.getWorkerCommandRunner(request.workerId);
    if (!runCommand) {
      return {
        kind: "unavailable",
        reason: "the worker that asked for this login is no longer running",
      };
    }
    try {
      const result = await runCommand(request.verify, {
        timeoutSeconds: AUTH_VERIFY_TIMEOUT_SECONDS,
      });
      if (result.timedOut) {
        dependencies.logger?.warn(
          {
            event: "auth_request_verify_unavailable",
            requestId: request.requestId,
            workerId: request.workerId,
          },
          "Failed to run an auth verification command",
        );
        return {
          kind: "unavailable",
          reason: `the command did not finish within ${AUTH_VERIFY_TIMEOUT_SECONDS} seconds`,
        };
      }
      const output = summarizeAuthVerifyOutput(result.output);
      return result.exitCode === 0 ? { kind: "verified", output } : { kind: "failed", output };
    } catch (error) {
      dependencies.logger?.warn(
        {
          err: error,
          event: "auth_request_verify_unavailable",
          requestId: request.requestId,
          workerId: request.workerId,
        },
        "Failed to run an auth verification command",
      );
      return {
        kind: "unavailable",
        reason: "the command could not be run in the worker's shell",
      };
    }
  };
}
