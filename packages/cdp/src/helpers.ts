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
