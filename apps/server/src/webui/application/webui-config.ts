import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { DEFAULT_WEBUI_PORT } from "@klein/webui-api";

export const DEFAULT_WEBUI_HOST = "127.0.0.1";
export { DEFAULT_WEBUI_PORT };
export const DEFAULT_LOG_DIRECTORY = ".runtime/logs";

interface WebUiAppConfig {
  readonly runtime: { readonly logDir?: string };
  readonly features: {
    readonly webui?: {
      readonly enabled: boolean;
      readonly host?: string;
      readonly port?: number;
      readonly allowedHosts?: readonly string[];
      readonly cloudflared?: {
        readonly enabled: boolean;
        readonly teamDomain?: string;
        readonly audience?: string;
      };
    };
  };
  readonly owner?: { readonly email?: string };
}

export interface ResolvedWebUiConfig {
  readonly enabled: boolean;
  readonly host: string;
  readonly port: number;
  readonly cloudflaredEnabled: boolean;
  readonly ownerEmail: string | undefined;
  readonly allowedHosts: readonly string[];
  readonly cloudflareTeamDomain: string | undefined;
  readonly cloudflareAudience: string | undefined;
}

export function resolveLogDirectory(config: WebUiAppConfig): string {
  return resolve(config.runtime.logDir ?? DEFAULT_LOG_DIRECTORY);
}

export function resolveWebUiStaticDirectory(
  executablePath = process.argv[1],
  workingDirectory = process.cwd(),
): string {
  const executableDirectory = executablePath ? dirname(resolve(executablePath)) : undefined;
  const candidates = [
    ...(executableDirectory ? [resolve(executableDirectory, "web")] : []),
    resolve(workingDirectory, "dist/web"),
  ];
  const staticDirectory = candidates.find((candidate) => existsSync(candidate));

  if (!staticDirectory) {
    throw new Error(`Web UI static directory was not found. Tried: ${candidates.join(", ")}`);
  }

  return staticDirectory;
}

export function resolveWebUiConfig(config: WebUiAppConfig): ResolvedWebUiConfig {
  const webui = config.features.webui;

  return {
    enabled: webui?.enabled ?? false,
    host: webui?.host ?? DEFAULT_WEBUI_HOST,
    port: webui?.port ?? DEFAULT_WEBUI_PORT,
    cloudflaredEnabled: webui?.cloudflared?.enabled ?? false,
    ownerEmail: config.owner?.email,
    allowedHosts: webui?.allowedHosts ?? [],
    cloudflareTeamDomain: webui?.cloudflared?.teamDomain,
    cloudflareAudience: webui?.cloudflared?.audience,
  };
}
