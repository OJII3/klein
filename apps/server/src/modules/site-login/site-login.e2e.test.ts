import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import test from "node:test";

import { createAgentBrowserEnvironment } from "@klein/pi-agent-browser-mcp";
import { BrowserDisplayManager } from "../../runtime/browser/display";
import { agentBrowserSessionName } from "../../runtime/pi/agent-browser-mcp";
import { createTempDir } from "../../testing/temp-dir";
import { generateTotp } from "./domain/site-login";
import { SiteLoginService, saveSiteLoginFromSecret } from "./application/site-login-service";
import { CdpSiteLoginBrowser } from "./infrastructure/cdp-site-login-browser";
import { FileSiteLoginStore } from "./infrastructure/file-site-login-store";
import { NodeSha1Hasher } from "./infrastructure/node-sha1-hasher";
import { SecretCipher, secretKeyPath } from "@modules/secrets/infrastructure/secret-cipher";

const USERNAME = "alice@example.test";
const PASSWORD = "correct horse battery staple";
const TOTP_SECRET = "JBSWY3DPEHPK3PXP";

const browserAvailable = detectBrowser();
const e2eOptions = { skip: !browserAvailable };

test("signs in, reuses the saved session, and recovers after expiry", e2eOptions, async () => {
  await using temp = await createTempDir("klein-site-login-");
  const site = await startMockSite({ now: () => new Date() });
  const browserOptions = await createBrowserOptions(temp.path, "900000000000000001");
  try {
    const service = await createService(temp.path, browserOptions);
    await saveLogin(temp.path, site.origin, new Date(), {
      verifyUrl: `${site.origin}/dashboard`,
    });

    const first = await service.ensureLogin("123", "mock-site");
    assert.equal(first.kind, "authenticated");
    if (first.kind === "authenticated") {
      assert.equal(first.reusedSession, false);
      assert.equal(first.url, `${site.origin}/dashboard`);
      assert.equal(first.title, "Mock dashboard");
    }
    assert.equal(site.completedLogins, 1);

    const raw = await readFile(
      join(temp.path, "users", "123", "credentials", "site-logins", "mock-site.json"),
      "utf8",
    );
    assert.doesNotMatch(raw, new RegExp(escapeRegExp(PASSWORD), "u"));
    assert.doesNotMatch(raw, new RegExp(escapeRegExp(USERNAME), "u"));
    assert.doesNotMatch(raw, /alice/iu);

    const second = await service.ensureLogin("123", "mock-site");
    assert.equal(second.kind, "authenticated");
    if (second.kind === "authenticated") assert.equal(second.reusedSession, true);
    assert.equal(site.completedLogins, 1);

    site.invalidateSessions();

    const recovered = await service.ensureLogin("123", "mock-site");
    assert.equal(recovered.kind, "authenticated");
    if (recovered.kind === "authenticated") assert.equal(recovered.reusedSession, false);
    assert.equal(site.completedLogins, 2);

    const serialized = JSON.stringify([first, second, recovered]);
    assert.doesNotMatch(serialized, new RegExp(escapeRegExp(PASSWORD), "u"));
    assert.doesNotMatch(serialized, new RegExp(escapeRegExp(USERNAME), "u"));
  } finally {
    await site.close();
    closeBrowser(browserOptions);
  }
});

test("generates the TOTP code without exposing the secret", e2eOptions, async () => {
  await using temp = await createTempDir("klein-site-login-totp-");
  const now = new Date("2026-01-01T00:00:00.000Z");
  const site = await startMockSite({ now: () => now, totpSecret: TOTP_SECRET });
  const browserOptions = await createBrowserOptions(temp.path, "900000000000000002");
  try {
    const service = await createService(temp.path, browserOptions, now);
    await saveLogin(temp.path, site.origin, now, {
      verifyUrl: `${site.origin}/dashboard`,
      totpSecret: TOTP_SECRET,
    });

    const result = await service.ensureLogin("123", "mock-site");
    assert.equal(result.kind, "authenticated");
    if (result.kind === "authenticated") assert.equal(result.url, `${site.origin}/dashboard`);
    assert.equal(site.completedLogins, 1);
    assert.equal(site.totpLogins, 1);

    const raw = await readFile(
      join(temp.path, "users", "123", "credentials", "site-logins", "mock-site.json"),
      "utf8",
    );
    assert.doesNotMatch(raw, new RegExp(escapeRegExp(PASSWORD), "u"));
    assert.doesNotMatch(raw, new RegExp(escapeRegExp(TOTP_SECRET), "u"));
    assert.doesNotMatch(JSON.stringify(result), new RegExp(escapeRegExp(TOTP_SECRET), "u"));
  } finally {
    await site.close();
    closeBrowser(browserOptions);
  }
});

async function createBrowserOptions(
  directory: string,
  userId: string,
): Promise<ConstructorParameters<typeof CdpSiteLoginBrowser>[0]> {
  const { display } = await new BrowserDisplayManager().ensure({
    logFile: join(directory, "browser-display.log"),
  });
  return {
    environment: createAgentBrowserEnvironment({
      session: agentBrowserSessionName(userId),
      profileDirectory: join(directory, "browser-profile"),
      display,
    }),
  };
}

async function createService(
  agentDir: string,
  browserOptions: ConstructorParameters<typeof CdpSiteLoginBrowser>[0],
  now?: Date,
): Promise<SiteLoginService> {
  return new SiteLoginService({
    logins: new FileSiteLoginStore(agentDir, new SecretCipher(secretKeyPath(agentDir))),
    sha1Hasher: new NodeSha1Hasher(),
    browser: new CdpSiteLoginBrowser(browserOptions),
    ...(now ? { now: () => now } : {}),
  });
}

async function saveLogin(
  agentDir: string,
  origin: string,
  now: Date,
  options: { readonly verifyUrl?: string; readonly totpSecret?: string },
): Promise<void> {
  const saved = await saveSiteLoginFromSecret(
    new FileSiteLoginStore(agentDir, new SecretCipher(secretKeyPath(agentDir))),
    "123",
    "mock-site",
    {
      loginUrl: `${origin}/login`,
      username: USERNAME,
      password: PASSWORD,
      ...(options.verifyUrl ? { verifyUrl: options.verifyUrl } : {}),
      ...(options.totpSecret ? { totpSecret: options.totpSecret } : {}),
    },
    now.toISOString(),
    now,
  );
  assert.equal(saved, true);
}

interface MockSite {
  readonly origin: string;
  readonly completedLogins: number;
  readonly totpLogins: number;
  invalidateSessions(): void;
  close(): Promise<void>;
}

interface MockSiteOptions {
  readonly now: () => Date;
  readonly totpSecret?: string;
}

async function startMockSite(options: MockSiteOptions): Promise<MockSite> {
  const sessions = new Set<string>();
  const pending = new Map<string, string>();
  let completedLogins = 0;
  let totpLogins = 0;
  let origin = "";

  const server = createServer((request, response) => {
    handleRequest(request, response).catch(() => {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end("error");
    });
  });

  async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", origin);

    if (request.method === "GET" && url.pathname === "/login") {
      sendLoginForm(response, 200);
      return;
    }

    if (request.method === "POST" && url.pathname === "/login") {
      const body = new URLSearchParams(await readBody(request));
      if (body.get("username") !== USERNAME || body.get("password") !== PASSWORD) {
        sendLoginForm(response, 401);
        return;
      }
      if (options.totpSecret) {
        const pendingId = randomUUID();
        pending.set(pendingId, USERNAME);
        response.setHeader("set-cookie", `pending=${pendingId}; HttpOnly; Path=/; SameSite=Lax`);
        sendTotpForm(response, 200);
        return;
      }
      completeLogin(response);
      return;
    }

    if (request.method === "POST" && url.pathname === "/login/otp") {
      const body = new URLSearchParams(await readBody(request));
      const pendingId = cookieValue(request, "pending");
      const expected = generateTotp(options.totpSecret ?? "", options.now(), (data) =>
        new NodeSha1Hasher().hash(data),
      );
      if (!pendingId || !pending.has(pendingId) || body.get("otp") !== expected) {
        sendTotpForm(response, 401);
        return;
      }
      pending.delete(pendingId);
      totpLogins += 1;
      completeLogin(response);
      return;
    }

    if (request.method === "GET" && url.pathname === "/dashboard") {
      const sessionId = cookieValue(request, "sid");
      if (!sessionId || !sessions.has(sessionId)) {
        sendLoginForm(response, 401);
        return;
      }
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><html><head><title>Mock dashboard</title></head><body><h1>Dashboard</h1><p>Signed in</p></body></html>",
      );
      return;
    }

    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
  }

  function completeLogin(response: ServerResponse): void {
    const sessionId = randomUUID();
    sessions.add(sessionId);
    completedLogins += 1;
    response.writeHead(303, {
      location: "/dashboard",
      "set-cookie": `sid=${sessionId}; HttpOnly; Path=/; SameSite=Lax`,
    });
    response.end();
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock site did not bind.");
  origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,
    get completedLogins() {
      return completedLogins;
    },
    get totpLogins() {
      return totpLogins;
    },
    invalidateSessions() {
      sessions.clear();
    },
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

function sendLoginForm(response: ServerResponse, status: number): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(
    [
      "<!doctype html><html><head><title>Mock login</title></head><body>",
      "<h1>Sign in</h1>",
      '<form method="post" action="/login">',
      '<label>Username <input name="username" autocomplete="username"></label>',
      '<label>Password <input name="password" type="password" autocomplete="current-password"></label>',
      '<button type="submit">Sign in</button>',
      "</form></body></html>",
    ].join(""),
  );
}

function sendTotpForm(response: ServerResponse, status: number): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(
    [
      "<!doctype html><html><head><title>Mock verification</title></head><body>",
      "<h1>Verification code</h1>",
      '<form method="post" action="/login/otp">',
      '<label>Code <input name="otp" autocomplete="one-time-code" inputmode="numeric"></label>',
      '<button type="submit">Verify</button>',
      "</form></body></html>",
    ].join(""),
  );
}

function cookieValue(request: IncomingMessage, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function detectBrowser(): boolean {
  const version = spawnSync("agent-browser", ["--version"], { encoding: "utf8" });
  if (version.status !== 0) return false;
  const doctor = spawnSync("agent-browser", ["doctor"], { encoding: "utf8", timeout: 30_000 });
  return doctor.status === 0 && doctor.stdout.includes("Chrome for Testing");
}

function closeBrowser(options: ConstructorParameters<typeof CdpSiteLoginBrowser>[0]): void {
  spawnSync("agent-browser", ["close"], {
    encoding: "utf8",
    env: { ...process.env, ...options.environment },
  });
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}
