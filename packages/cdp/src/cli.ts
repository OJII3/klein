#!/usr/bin/env bun
import { writeFile } from "node:fs/promises";

import { CdpConnection } from "./connection";
import { listTargets, resolveDevToolsPort } from "./endpoint";
import {
  createClickEvents,
  FOCUSED_EDITABLE_CHECK_EXPRESSION,
  isRecord,
  parseClip,
  parseJson,
  parseKinds,
  parseScale,
  parseSerializedResult,
  selectTarget,
  SERIALIZE_RESULT_FUNCTION,
  UNPRINTABLE_RESULT_HINT,
  type ScreenshotClip,
} from "./helpers";

interface ParsedArguments {
  readonly positionals: readonly string[];
  readonly options: ReadonlyMap<string, string>;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed.positionals[0];
  if (
    command === undefined ||
    command === "help" ||
    parsed.options.has("help") ||
    parsed.options.has("h")
  ) {
    printHelp();
    return;
  }

  switch (command) {
    case "targets":
      await printTargets(parsed);
      return;
    case "eval":
      await evaluate(parsed);
      return;
    case "shot":
      await screenshot(parsed);
      return;
    case "click":
      await click(parsed);
      return;
    case "type":
      await typeText(parsed);
      return;
    case "call":
      await call(parsed);
      return;
    default:
      throw new Error(`Unknown command: ${command}. Run \`klein-cdp --help\` for usage.`);
  }
}

async function printTargets(parsed: ParsedArguments): Promise<void> {
  const port = await resolvePort(parsed);
  const targets = await listTargets(port);
  if (targets.length === 0) {
    console.log("No DevTools targets.");
    return;
  }
  for (const target of targets) {
    console.log(`${target.type}\t${target.url}\t${target.title}`);
  }
}

async function evaluate(parsed: ParsedArguments): Promise<void> {
  const expression = parsed.positionals[1];
  if (expression === undefined) throw new Error("Missing JavaScript expression.");

  await withTarget(parsed, async (connection) => {
    const response = await connection.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
    });
    if (!isRecord(response)) throw new Error("The browser returned an unexpected result.");
    if (isRecord(response.exceptionDetails)) {
      throw new Error(formatException(response.exceptionDetails));
    }
    const remote = response.result;
    if (!isRecord(remote)) throw new Error(UNPRINTABLE_RESULT_HINT);
    if (Object.hasOwn(remote, "value")) {
      console.log(formatValue(remote.value));
      return;
    }
    const objectId = typeof remote.objectId === "string" ? remote.objectId : undefined;
    if (objectId === undefined) throw new Error(UNPRINTABLE_RESULT_HINT);

    const serialized = await connection.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: SERIALIZE_RESULT_FUNCTION,
      returnByValue: true,
    });
    if (!isRecord(serialized)) throw new Error("The browser returned an unexpected result.");
    if (isRecord(serialized.exceptionDetails)) {
      throw new Error(formatException(serialized.exceptionDetails));
    }
    const serializedValue = isRecord(serialized.result) ? serialized.result.value : undefined;
    const result = parseSerializedResult(serializedValue);
    if (result.reason !== undefined) throw new Error(result.reason);
    console.log(formatValue(result.value));
  });
}

async function screenshot(parsed: ParsedArguments): Promise<void> {
  const output = parsed.positionals[1];
  if (output === undefined) throw new Error("Missing screenshot output path.");

  const scale = parseScale(parsed.options.get("scale"));
  const clipOption = parsed.options.get("clip");

  await withTarget(parsed, async (connection) => {
    const clip = clipOption
      ? parseClip(clipOption)
      : scale === undefined
        ? undefined
        : await contentClip(connection);
    const params: Record<string, unknown> = { format: "png" };
    if (clip) {
      params.clip = { ...clip, scale: scale ?? 1 };
      params.captureBeyondViewport = true;
    }

    const response = await connection.send("Page.captureScreenshot", params);
    const data =
      isRecord(response) && typeof response.data === "string" ? response.data : undefined;
    if (!data) throw new Error("The browser returned no screenshot data.");
    await writeFile(output, Buffer.from(data, "base64"));
    console.log(`Saved ${output}`);
  });
}

async function click(parsed: ParsedArguments): Promise<void> {
  const x = parseCoordinate(parsed.positionals[1], "x");
  const y = parseCoordinate(parsed.positionals[2], "y");

  await withTarget(parsed, async (connection) => {
    for (const event of createClickEvents(x, y)) {
      await connection.send("Input.dispatchMouseEvent", event);
    }
    console.log(`Clicked (${x}, ${y}).`);
  });
}

async function typeText(parsed: ParsedArguments): Promise<void> {
  const text = parsed.positionals.slice(1).join(" ");
  if (text.length === 0) throw new Error("Missing text to type.");

  await withTarget(parsed, async (connection) => {
    const focus = await connection.send("Runtime.evaluate", {
      expression: FOCUSED_EDITABLE_CHECK_EXPRESSION,
      returnByValue: true,
    });
    if (!isRecord(focus)) throw new Error("The browser returned an unexpected result.");
    if (isRecord(focus.exceptionDetails)) {
      throw new Error(formatException(focus.exceptionDetails));
    }
    const reason = isRecord(focus.result) ? focus.result.value : undefined;
    if (typeof reason === "string" && reason.length > 0) throw new Error(reason);

    await connection.send("Input.insertText", { text });
    console.log(`Typed ${text.length} characters.`);
  });
}

async function call(parsed: ParsedArguments): Promise<void> {
  const method = parsed.positionals[1];
  if (method === undefined) throw new Error("Missing CDP method.");
  const rawParams = parsed.positionals[2] ?? "{}";
  const params = parseJson(rawParams);
  if (!isRecord(params)) throw new Error(`Invalid JSON parameters: ${rawParams}`);

  await withTarget(parsed, async (connection) => {
    console.log(formatValue(await connection.send(method, params)));
  });
}

async function withTarget(
  parsed: ParsedArguments,
  work: (connection: CdpConnection) => Promise<void>,
): Promise<void> {
  const port = await resolvePort(parsed);
  const targets = await listTargets(port);
  const filter = parsed.options.get("filter");
  const kinds = parseKinds(parsed.options.get("kind"));
  const target = selectTarget(targets, { kinds, ...(filter === undefined ? {} : { filter }) });
  if (!target) {
    throw new Error(
      `No ${kinds.join("/")} target matched. Run \`klein-cdp targets\` to list targets.`,
    );
  }
  if (!target.webSocketDebuggerUrl) {
    throw new Error(`Target ${target.id} has no WebSocket debugger URL.`);
  }

  const connection = await CdpConnection.connect(target.webSocketDebuggerUrl);
  try {
    await work(connection);
  } finally {
    connection.close();
  }
}

async function resolvePort(parsed: ParsedArguments): Promise<number> {
  const profile = parsed.options.get("profile");
  const port = process.env.CDP_PORT;
  const endpoint = await resolveDevToolsPort({
    ...(profile === undefined ? {} : { profile }),
    ...(port === undefined ? {} : { port }),
  });
  return endpoint.port;
}

async function contentClip(connection: CdpConnection): Promise<ScreenshotClip> {
  const metrics = await connection.send("Page.getLayoutMetrics");
  const content =
    isRecord(metrics) && isRecord(metrics.cssContentSize)
      ? metrics.cssContentSize
      : isRecord(metrics) && isRecord(metrics.contentSize)
        ? metrics.contentSize
        : undefined;
  const width = content && typeof content.width === "number" ? content.width : undefined;
  const height = content && typeof content.height === "number" ? content.height : undefined;
  if (width === undefined || height === undefined) {
    throw new Error("The browser did not report the page size for screenshot scaling.");
  }
  return { x: 0, y: 0, width, height };
}

function parseArgs(args: readonly string[]): ParsedArguments {
  const positionals: string[] = [];
  const options = new Map<string, string>();

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) continue;
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }

    const separator = argument.indexOf("=");
    if (separator >= 0) {
      options.set(argument.slice(2, separator), argument.slice(separator + 1));
      continue;
    }

    const name = argument.slice(2);
    const value = args[index + 1];
    if (value !== undefined && !value.startsWith("--")) {
      options.set(name, value);
      index += 1;
    } else {
      options.set(name, "");
    }
  }

  return { positionals, options };
}

function parseCoordinate(value: string | undefined, name: string): number {
  if (value === undefined) throw new Error(`Missing ${name} coordinate.`);
  const coordinate = Number(value);
  if (!Number.isFinite(coordinate)) throw new TypeError(`Invalid ${name} coordinate: ${value}`);
  return coordinate;
}

function formatValue(value: unknown): string {
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2) ?? "undefined";
}

function formatException(details: Record<string, unknown>): string {
  const text = typeof details.text === "string" ? details.text : "JavaScript evaluation failed.";
  const exception = details.exception;
  const description =
    isRecord(exception) && typeof exception.description === "string"
      ? exception.description
      : undefined;
  return description === undefined ? text : `${text}: ${description}`;
}

function printHelp(): void {
  console.log(`klein-cdp — Chrome DevTools Protocol helper for the running agent-browser browser

Usage:
  klein-cdp targets
  klein-cdp eval <expr> [--filter=<url-substr>] [--kind=page,iframe]
  klein-cdp shot <out.png> [--clip=x,y,w,h] [--scale=n]
  klein-cdp click <x> <y>
  klein-cdp type <text>
  klein-cdp call <method> [json]

Options:
  --profile <dir>    Profile holding DevToolsActivePort (default: AGENT_BROWSER_PROFILE)
  --filter=<text>    Use the first target whose URL contains this text
  --kind=<types>     Target types to use, comma separated (default: page)
  --clip=x,y,w,h     Screenshot region in CSS pixels
  --scale=<n>        Screenshot scale factor
  --help             Show this help

Environment:
  AGENT_BROWSER_PROFILE  Profile directory used to find the DevTools port
  CDP_PORT               Connect to this local DevTools port instead

Examples:
  klein-cdp targets
  klein-cdp eval "document.title"
  klein-cdp click 420 310
  klein-cdp type "hello"
  klein-cdp shot login.png --clip=0,0,800,600 --scale=2
  klein-cdp targets --profile ~/.config/agent-browser/profile`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
