export interface CdpTarget {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}

export interface DevToolsPort {
  readonly port: number;
  readonly browserPath?: string;
}

export interface TargetSelection {
  readonly filter?: string;
  readonly kinds: readonly string[];
}

export interface ScreenshotClip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const FOCUSED_EDITABLE_CHECK_EXPRESSION = `(() => {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) {
    return "No element is focused. Click an input, textarea, or contenteditable field first.";
  }
  const tag = element.tagName.toLowerCase();
  if (tag !== "input" && tag !== "textarea" && !element.isContentEditable) {
    return "The focused element is <" + tag + ">, not an input, textarea, or contenteditable field.";
  }
  if ("disabled" in element && element.disabled) {
    return "The focused <" + tag + "> is disabled.";
  }
  if ("readOnly" in element && element.readOnly) {
    return "The focused <" + tag + "> is read-only.";
  }
  return "";
})()`;

export const UNPRINTABLE_RESULT_HINT =
  "The expression returned a value that cannot be printed. Return a JSON-safe value, for example `document.body.innerText`.";

export const SERIALIZED_RESULT_KEY = "__kleinCdpValue";
export const UNPRINTABLE_RESULT_KEY = "__kleinCdpUnprintable";

export const SERIALIZE_RESULT_FUNCTION = `function () {
  const seen = new WeakSet();
  const problem = (value) => {
    if (value === undefined) return "undefined";
    if (typeof value === "function") return "a function";
    if (typeof value === "symbol") return "a symbol";
    if (typeof value === "bigint") return "a bigint";
    if (typeof Node !== "undefined" && value instanceof Node) return "a DOM node";
    if (value && typeof value === "object") {
      if (seen.has(value)) return "a circular reference";
      seen.add(value);
      for (const key of Object.keys(value)) {
        const nested = problem(value[key]);
        if (nested) return nested;
      }
      seen.delete(value);
    }
    return undefined;
  };
  const reason = problem(this);
  if (reason) return { ${UNPRINTABLE_RESULT_KEY}: reason };
  return { ${SERIALIZED_RESULT_KEY}: JSON.parse(JSON.stringify(this)) };
}`;

export function parseSerializedResult(value: unknown): {
  readonly value?: unknown;
  readonly reason?: string;
} {
  if (!isRecord(value)) return { reason: UNPRINTABLE_RESULT_HINT };
  const reason = value[UNPRINTABLE_RESULT_KEY];
  if (typeof reason === "string") {
    return { reason: `${UNPRINTABLE_RESULT_HINT} The result was ${reason}.` };
  }
  if (!Object.hasOwn(value, SERIALIZED_RESULT_KEY)) {
    return { reason: UNPRINTABLE_RESULT_HINT };
  }
  return { value: value[SERIALIZED_RESULT_KEY] };
}

export function parseDevToolsActivePort(content: string): DevToolsPort | undefined {
  const [portLine, browserPath] = content.split(/\r?\n/u);
  if (!portLine || !/^\d+$/u.test(portLine)) return undefined;
  const port = Number.parseInt(portLine, 10);
  if (port <= 0 || port > 65_535) return undefined;
  return {
    port,
    ...(browserPath?.startsWith("/devtools/") ? { browserPath } : {}),
  };
}

export function selectTarget(
  targets: readonly CdpTarget[],
  selection: TargetSelection,
): CdpTarget | undefined {
  return targets.find(
    (target) =>
      selection.kinds.includes(target.type) &&
      (selection.filter === undefined || target.url.includes(selection.filter)),
  );
}

export function parseKinds(value: string | undefined): readonly string[] {
  const kinds = (value ?? "page")
    .split(",")
    .map((kind) => kind.trim())
    .filter(Boolean);
  return kinds.length > 0 ? kinds : ["page"];
}

export function parseClip(value: string): ScreenshotClip {
  const parts = value.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new Error(`Invalid clip "${value}". Use --clip=x,y,width,height.`);
  }
  const [x, y, width, height] = parts;
  if (x === undefined || y === undefined || width === undefined || height === undefined) {
    throw new Error(`Invalid clip "${value}". Use --clip=x,y,width,height.`);
  }
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid clip "${value}". Width and height must be positive.`);
  }
  return { x, y, width, height };
}

export function parseScale(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const scale = Number(value);
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`Invalid scale "${value}". Use a positive number.`);
  }
  return scale;
}

export function createClickEvents(x: number, y: number): readonly Record<string, unknown>[] {
  return [
    { type: "mouseMoved", x, y, button: "none", buttons: 0 },
    { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 },
    { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 },
  ];
}

export function toTarget(value: unknown): CdpTarget | undefined {
  if (!isRecord(value)) return undefined;
  const { id, type, title, url, webSocketDebuggerUrl } = value;
  if (typeof id !== "string" || typeof type !== "string" || typeof url !== "string") {
    return undefined;
  }
  return {
    id,
    type,
    title: typeof title === "string" ? title : "",
    url,
    ...(typeof webSocketDebuggerUrl === "string" ? { webSocketDebuggerUrl } : {}),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
