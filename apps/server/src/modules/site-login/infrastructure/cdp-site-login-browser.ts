import { spawn } from "node:child_process";

import { isRecord, parseJson } from "@shared/type-guards";

import type { SiteSession, SiteSessionCookie } from "../domain/site-login";
import type {
  SiteLoginBrowser,
  SiteLoginPage,
  SiteLoginPageState,
} from "../ports/site-login-browser";

const AGENT_BROWSER_COMMAND = "agent-browser";
const AGENT_BROWSER_TIMEOUT_MS = 60_000;
const CDP_COMMAND_TIMEOUT_MS = 15_000;
const PAGE_LOAD_TIMEOUT_MS = 10_000;
const SUBMIT_LOAD_TIMEOUT_MS = 5_000;

const PAGE_STATE_SCRIPT = `(() => {
  const visible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const inputs = [...document.querySelectorAll("input")];
  const hint = (input) => [
    input.name,
    input.id,
    input.autocomplete,
    input.placeholder,
    input.getAttribute("aria-label"),
    input.inputMode,
  ].join(" ");
  const password = inputs.find((input) => input.type === "password" && visible(input));
  const username = inputs.find((input) => {
    if (input === password || !visible(input)) return false;
    const type = (input.type || "text").toLowerCase();
    if (!["text", "email", "tel"].includes(type)) return false;
    return input.autocomplete === "username" || /user|email|login|account|phone/i.test(hint(input));
  }) ?? inputs.find((input) => {
    if (input === password || !visible(input)) return false;
    const type = (input.type || "text").toLowerCase();
    return type === "text" || type === "email";
  });
  const totp = inputs.find((input) => {
    if (!visible(input)) return false;
    return input.autocomplete === "one-time-code" || /otp|totp|one[- ]?time|verification|code/i.test(hint(input));
  });
  const buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button]")].filter(visible);
  const submit = buttons.find((button) => /sign.?in|log.?in|submit|continue|next|verify/i.test([
    button.innerText,
    button.value,
    button.getAttribute("aria-label"),
  ].join(" "))) ?? buttons[0];
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    hasUsernameField: Boolean(username),
    hasPasswordField: Boolean(password),
    hasTotpField: Boolean(totp),
    hasSubmit: Boolean(submit),
  };
})()`;

const SUBMIT_SCRIPT = `(() => {
  const visible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const buttons = [...document.querySelectorAll("button, input[type=submit], input[type=button]")].filter(visible);
  const submit = buttons.find((button) => /sign.?in|log.?in|submit|continue|next|verify/i.test([
    button.innerText,
    button.value,
    button.getAttribute("aria-label"),
  ].join(" "))) ?? buttons[0];
  if (submit) {
    submit.click();
    return true;
  }
  const form = document.querySelector("form");
  if (!form) return false;
  form.requestSubmit();
  return true;
})()`;

function focusScript(kind: "username" | "password" | "totp"): string {
  return `(() => {
    const visible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const inputs = [...document.querySelectorAll("input")];
    const hint = (input) => [
      input.name,
      input.id,
      input.autocomplete,
      input.placeholder,
      input.getAttribute("aria-label"),
      input.inputMode,
    ].join(" ");
    const password = inputs.find((input) => input.type === "password" && visible(input));
    const username = inputs.find((input) => {
      if (input === password || !visible(input)) return false;
      const type = (input.type || "text").toLowerCase();
      if (!["text", "email", "tel"].includes(type)) return false;
      return input.autocomplete === "username" || /user|email|login|account|phone/i.test(hint(input));
    }) ?? inputs.find((input) => {
      if (input === password || !visible(input)) return false;
      const type = (input.type || "text").toLowerCase();
      return type === "text" || type === "email";
    });
    const totp = inputs.find((input) => {
      if (!visible(input)) return false;
      return input.autocomplete === "one-time-code" || /otp|totp|one[- ]?time|verification|code/i.test(hint(input));
    });
    const input = ${JSON.stringify(kind)} === "username" ? username : ${JSON.stringify(kind)} === "password" ? password : totp;
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, "");
    else input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.focus();
    return document.activeElement === input;
  })()`;
}

export interface CdpSiteLoginBrowserOptions {
  readonly environment: Readonly<Record<string, string>>;
}

export class CdpSiteLoginBrowser implements SiteLoginBrowser {
  constructor(private readonly options: CdpSiteLoginBrowserOptions) {}

  async open(url: string, session?: SiteSession): Promise<SiteLoginPage> {
    const wsUrl = await resolveCdpUrl(this.options);
    let connection: CdpConnection | undefined;
    let page: CdpSiteLoginPage | undefined;
    try {
      connection = await CdpConnection.connect(wsUrl);
      const targetId = await connection.createTarget();
      const sessionId = await connection.attach(targetId);
      page = new CdpSiteLoginPage(connection, targetId, sessionId);
      await page.initialize();
      if (session && session.cookies.length > 0) await page.restoreSession(session);
      await page.navigate(url);
      return page;
    } catch (error) {
      if (page) await page[Symbol.asyncDispose]();
      else connection?.close();
      throw new Error("Could not open the browser page.", { cause: error });
    }
  }
}

class CdpSiteLoginPage implements SiteLoginPage {
  private mainFrameId = "";
  private lastDocumentStatus: number | undefined;
  private lastUrl = "";
  private readonly hosts = new Set<string>();
  private removeResponseListener: (() => void) | undefined;

  constructor(
    private readonly connection: CdpConnection,
    private readonly targetId: string,
    private readonly sessionId: string,
  ) {}

  async initialize(): Promise<void> {
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    const frameTree = await this.send("Page.getFrameTree");
    this.mainFrameId = readNestedString(frameTree, "frameTree", "frame", "id") ?? "";
    this.removeResponseListener = this.connection.on(
      "Network.responseReceived",
      (params, sessionId) => {
        if (sessionId !== this.sessionId) return;
        if (params.type !== "Document") return;
        const frameId = readString(params, "frameId");
        if (frameId !== undefined && this.mainFrameId && frameId !== this.mainFrameId) return;
        const response = readRecord(params, "response");
        const status = response ? readNumber(response, "status") : undefined;
        if (status !== undefined) this.lastDocumentStatus = status;
      },
    );
  }

  async navigate(url: string): Promise<SiteLoginPageState> {
    this.lastDocumentStatus = undefined;
    const host = hostOf(url);
    if (host) this.hosts.add(host);
    const loaded = this.waitForLoad(PAGE_LOAD_TIMEOUT_MS);
    const result = await this.send("Page.navigate", { url });
    if (readString(result, "errorText")) {
      throw new Error("The browser could not open the login page.");
    }
    await loaded;
    await this.waitForReady();
    return this.state();
  }

  async state(): Promise<SiteLoginPageState> {
    const raw = await this.evaluate(PAGE_STATE_SCRIPT);
    if (!isRecord(raw)) throw new Error("The browser could not read the page.");
    const value = raw;
    const url = readString(value, "url") ?? this.lastUrl;
    const title = readString(value, "title") ?? "";
    this.lastUrl = url;
    const host = hostOf(url);
    if (host) this.hosts.add(host);
    const httpStatus = await this.readHttpStatus();
    return {
      url,
      title,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      hasUsernameField: value.hasUsernameField === true,
      hasPasswordField: value.hasPasswordField === true,
      hasTotpField: value.hasTotpField === true,
      hasSubmit: value.hasSubmit === true,
    };
  }

  async fillCredentials(username: string, password: string): Promise<void> {
    if (!(await this.focusField("username"))) {
      throw new Error("The login form has no username field.");
    }
    await this.insertText(username);
    if (!(await this.focusField("password"))) {
      throw new Error("The login form has no password field.");
    }
    await this.insertText(password);
  }

  async fillTotp(code: string): Promise<void> {
    if (!(await this.focusField("totp"))) {
      throw new Error("The login form has no verification-code field.");
    }
    await this.insertText(code);
  }

  async submit(): Promise<SiteLoginPageState> {
    const before = await this.state();
    const loaded = this.waitForLoad(SUBMIT_LOAD_TIMEOUT_MS);
    const clicked = await this.evaluate(SUBMIT_SCRIPT);
    if (clicked !== true) {
      await this.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      });
      await this.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
      });
    }
    await loaded;
    await this.waitForReady();

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const state = await this.state().catch(() => undefined);
      if (state && (state.url !== before.url || state.hasTotpField || !state.hasPasswordField)) {
        return state;
      }
      await delay(150);
    }
    return this.state();
  }

  async cookies(): Promise<readonly SiteSessionCookie[]> {
    const result = await this.connection.send("Storage.getCookies", {});
    const cookies = readArray(result, "cookies") ?? [];
    return cookies
      .map((cookie) => readCookie(cookie))
      .filter((cookie): cookie is SiteSessionCookie => cookie !== undefined)
      .filter(
        (cookie) =>
          this.hosts.size === 0 || [...this.hosts].some((host) => matchesHost(cookie.domain, host)),
      );
  }

  async restoreSession(session: SiteSession): Promise<void> {
    await this.connection.send("Storage.setCookies", {
      cookies: session.cookies.map(toCookieParam),
    });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.removeResponseListener?.();
    try {
      await this.connection.send("Target.closeTarget", { targetId: this.targetId });
    } catch {
      this.connection.close();
      return;
    }
    this.connection.close();
  }

  private send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return this.connection.send(method, params, this.sessionId);
  }

  private async evaluate(expression: string): Promise<unknown> {
    const response = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (readRecord(response, "exceptionDetails")) {
      throw new Error("The browser could not read the page.");
    }
    return readRecord(response, "result")?.value;
  }

  private async focusField(kind: "username" | "password" | "totp"): Promise<boolean> {
    return (await this.evaluate(focusScript(kind))) === true;
  }

  private async insertText(text: string): Promise<void> {
    await this.send("Input.insertText", { text });
  }

  private waitForLoad(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const remove = this.connection.on("Page.loadEventFired", (_params, sessionId) => {
        if (sessionId !== this.sessionId) return;
        cleanup();
        resolve();
      });
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        remove();
      };
      timer = setTimeout(() => {
        cleanup();
        resolve();
      }, timeoutMs);
    });
  }

  private async waitForReady(): Promise<void> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        if ((await this.evaluate("document.readyState")) === "complete") break;
      } catch {
        // Why: navigation replaces the execution context, so the next poll targets the new one.
      }
      await delay(100);
    }
    await delay(150);
  }

  private async readHttpStatus(): Promise<number | undefined> {
    const value = await this.evaluate(
      `(() => {
        const entry = performance.getEntriesByType("navigation")[0];
        return entry && "responseStatus" in entry ? entry.responseStatus : 0;
      })()`,
    ).catch(() => undefined);
    if (typeof value === "number" && value > 0) return value;
    return this.lastDocumentStatus;
  }
}

class CdpConnection {
  private readonly pending = new Map<
    number,
    {
      readonly method: string;
      readonly resolve: (value: unknown) => void;
      readonly reject: (reason: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly listeners = new Map<
    string,
    Set<(params: Record<string, unknown>, sessionId: string | undefined) => void>
  >();
  private nextId = 1;

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.handleMessage(event.data);
    });
    socket.addEventListener("close", () => {
      this.rejectAll(new Error("The browser connection closed."));
    });
  }

  static connect(url: string): Promise<CdpConnection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("The browser connection timed out."));
      }, CDP_COMMAND_TIMEOUT_MS);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpConnection(socket));
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          socket.close();
          reject(new Error("The browser connection failed."));
        },
        { once: true },
      );
    });
  }

  async createTarget(): Promise<string> {
    const result = await this.send("Target.createTarget", { url: "about:blank" });
    const targetId = readString(result, "targetId");
    if (!targetId) throw new Error("The browser did not create a page.");
    return targetId;
  }

  async attach(targetId: string): Promise<string> {
    const result = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = readString(result, "sessionId");
    if (!sessionId) throw new Error("The browser did not attach to the page.");
    return sessionId;
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId;
      this.nextId += 1;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The browser did not respond to ${method}.`));
      }, CDP_COMMAND_TIMEOUT_MS);
      this.pending.set(id, { method, resolve, reject, timer });
      try {
        this.socket.send(
          JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }),
        );
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`The browser did not accept ${method}.`));
      }
    });
  }

  on(
    method: string,
    listener: (params: Record<string, unknown>, sessionId: string | undefined) => void,
  ): () => void {
    const listeners = this.listeners.get(method) ?? new Set();
    listeners.add(listener);
    this.listeners.set(method, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(method);
    };
  }

  close(): void {
    this.rejectAll(new Error("The browser connection closed."));
    this.socket.close();
  }

  private handleMessage(raw: string): void {
    const message = parseJson(raw);
    if (!isRecord(message)) return;

    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (isRecord(message.error)) {
        pending.reject(new Error(`Browser command failed: ${pending.method}.`));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (typeof message.method !== "string") return;
    const params = isRecord(message.params) ? message.params : {};
    const sessionId = typeof message.sessionId === "string" ? message.sessionId : undefined;
    for (const listener of this.listeners.get(message.method) ?? []) {
      listener(params, sessionId);
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

async function resolveCdpUrl(options: CdpSiteLoginBrowserOptions): Promise<string> {
  const environment = { ...process.env, ...options.environment };

  const existing = await runAgentBrowser(["get", "cdp-url"], environment);
  const existingUrl = existing.code === 0 ? extractCdpUrl(existing.stdout) : undefined;
  if (existingUrl) return existingUrl;

  const started = await runAgentBrowser(["open", "about:blank"], environment);
  if (started.code !== 0) throw new Error("Could not start the browser.");

  const created = await runAgentBrowser(["get", "cdp-url"], environment);
  const createdUrl = created.code === 0 ? extractCdpUrl(created.stdout) : undefined;
  if (!createdUrl) throw new Error("Could not reach the browser.");
  return createdUrl;
}

function extractCdpUrl(output: string): string | undefined {
  const match = /ws:\/\/[^\s]+/u.exec(output);
  return match?.[0];
}

function runAgentBrowser(
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
): Promise<{ readonly code: number | null; readonly stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(AGENT_BROWSER_COMMAND, [...args], {
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("The browser did not respond in time."));
    }, AGENT_BROWSER_TIMEOUT_MS);

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 200_000) stdout = stdout.slice(-200_000);
    });
    child.stderr?.resume();
    child.once("error", () => finish(new Error("Could not run the browser.")));
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout });
    });
  });
}

function readRecord(value: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  const nested = value[key];
  return isRecord(nested) ? nested : undefined;
}

function readString(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) return undefined;
  const nested = value[key];
  return typeof nested === "string" ? nested : undefined;
}

function readNumber(value: unknown, key: string): number | undefined {
  if (!isRecord(value)) return undefined;
  const nested = value[key];
  return typeof nested === "number" ? nested : undefined;
}

function readArray(value: unknown, key: string): readonly unknown[] | undefined {
  if (!isRecord(value)) return undefined;
  const nested = value[key];
  return Array.isArray(nested) ? nested : undefined;
}

function readNestedString(value: unknown, ...keys: readonly string[]): string | undefined {
  let current: unknown = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return typeof current === "string" ? current : undefined;
}

function readCookie(value: unknown): SiteSessionCookie | undefined {
  if (!isRecord(value)) return undefined;
  const name = typeof value.name === "string" ? value.name : undefined;
  const cookieValue = typeof value.value === "string" ? value.value : undefined;
  const domain = typeof value.domain === "string" ? value.domain : undefined;
  const path = typeof value.path === "string" ? value.path : undefined;
  if (!name || cookieValue === undefined || !domain || !path) return undefined;

  const expires =
    typeof value.expires === "number" && value.expires > 0 ? value.expires : undefined;
  const httpOnly = typeof value.httpOnly === "boolean" ? value.httpOnly : undefined;
  const secure = typeof value.secure === "boolean" ? value.secure : undefined;
  const sameSite =
    value.sameSite === "Strict" || value.sameSite === "Lax" || value.sameSite === "None"
      ? value.sameSite
      : undefined;

  return {
    name,
    value: cookieValue,
    domain,
    path,
    ...(expires !== undefined ? { expires } : {}),
    ...(httpOnly !== undefined ? { httpOnly } : {}),
    ...(secure !== undefined ? { secure } : {}),
    ...(sameSite !== undefined ? { sameSite } : {}),
  };
}

function toCookieParam(cookie: SiteSessionCookie): Record<string, unknown> {
  return {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    ...(cookie.expires !== undefined ? { expires: cookie.expires } : {}),
    ...(cookie.httpOnly !== undefined ? { httpOnly: cookie.httpOnly } : {}),
    ...(cookie.secure !== undefined ? { secure: cookie.secure } : {}),
    ...(cookie.sameSite !== undefined ? { sameSite: cookie.sameSite } : {}),
  };
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

function matchesHost(domain: string, host: string): boolean {
  const normalized = domain.startsWith(".") ? domain.slice(1) : domain;
  return host === normalized || host.endsWith(`.${normalized}`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
