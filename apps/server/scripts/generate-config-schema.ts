import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ConfigSchema } from "../src/app/config/config-schema.ts";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const schemaPath = join(repositoryRoot, "config/config.schema.json");

export function renderConfigSchema(): string {
  const raw = `${JSON.stringify(ConfigSchema, null, 2)}\n`;
  const formatted = spawnSync(
    process.execPath,
    ["fmt", "--stdin-filepath=config/config.schema.json"],
    { cwd: repositoryRoot, input: raw, encoding: "utf8" },
  );
  if (formatted.error) throw formatted.error;
  if (formatted.status !== 0) {
    throw new Error(
      `bun fmt failed with status ${String(formatted.status)} while formatting the config schema:\n${formatted.stderr}`,
    );
  }
  return formatted.stdout;
}

export async function checkConfigSchema(): Promise<string | undefined> {
  const expected = renderConfigSchema();
  let actual: string;
  try {
    actual = await readFile(schemaPath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "config/config.schema.json is missing. Run `bun run generate:config-schema` to create it.";
    }
    throw error;
  }
  if (actual === expected) return undefined;
  return [
    "config/config.schema.json is out of date with ConfigSchema.",
    "Run `bun run generate:config-schema` and commit the result.",
  ].join("\n");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--check") {
    const drift = await checkConfigSchema();
    if (drift !== undefined) {
      process.stderr.write(`${drift}\n`);
      process.exitCode = 1;
    }
    return;
  }
  if (args.length > 0) {
    throw new Error(`Unknown arguments: ${args.join(" ")}`);
  }
  await writeFile(schemaPath, renderConfigSchema());
}

if (import.meta.main) {
  await main();
}
