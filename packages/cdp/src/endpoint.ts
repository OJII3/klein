import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  parseDevToolsActivePort,
  parseJson,
  toTarget,
  type CdpTarget,
  type DevToolsPort,
} from "./helpers";

const HTTP_TIMEOUT_MS = 10_000;

export async function resolveDevToolsPort(options: {
  readonly profile?: string;
  readonly port?: string;
}): Promise<DevToolsPort> {
  if (options.port !== undefined) {
    return { port: parsePort(options.port) };
  }

  const profile = options.profile ?? process.env.AGENT_BROWSER_PROFILE;
  if (!profile) {
    throw new Error(
      "No browser profile given. Set AGENT_BROWSER_PROFILE, pass --profile <dir>, or set CDP_PORT.",
    );
  }

  const file = resolve(profile, "DevToolsActivePort");
  let content: string;
  try {
    content = await readFile(file, "utf8");
  } catch {
    throw new Error(`No running browser found: ${file} is missing. Open a page first.`);
  }

  const parsed = parseDevToolsActivePort(content);
  if (!parsed) throw new Error(`Could not read the DevTools port from ${file}.`);
  return parsed;
}

export async function listTargets(port: number): Promise<readonly CdpTarget[]> {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`The DevTools HTTP endpoint returned ${response.status}.`);
  }

  const value = parseJson(await response.text());
  if (!Array.isArray(value)) {
    throw new TypeError("The DevTools HTTP endpoint returned an unexpected target list.");
  }
  return value.flatMap((entry) => {
    const target = toTarget(entry);
    return target ? [target] : [];
  });
}

function parsePort(value: string): number {
  if (!/^\d+$/u.test(value)) throw new Error(`Invalid CDP port: ${value}`);
  const port = Number.parseInt(value, 10);
  if (port <= 0 || port > 65_535) throw new Error(`Invalid CDP port: ${value}`);
  return port;
}
