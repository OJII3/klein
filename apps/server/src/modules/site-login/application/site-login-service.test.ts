import assert from "node:assert/strict";
import test from "node:test";
import pino, { type Logger } from "pino";

import {
  generateTotp,
  type SiteLogin,
  type SiteSession,
  type SiteSessionCookie,
} from "../domain/site-login";
import type {
  SiteLoginBrowser,
  SiteLoginPage,
  SiteLoginPageState,
} from "../ports/site-login-browser";
import { NodeSha1Hasher } from "../infrastructure/node-sha1-hasher";
import type { SiteLoginStore } from "../ports/site-login-store";
import { SiteLoginService, saveSiteLoginFromSecret } from "./site-login-service";

const USERNAME = "alice@example.test";
const PASSWORD = "correct horse battery staple";
const TOTP_SECRET = "JBSWY3DPEHPK3PXP";
const COOKIE: SiteSessionCookie = {
  name: "sid",
  value: "session-cookie-value",
  domain: "example.com",
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
};
const NOW = new Date("2026-01-01T00:00:00.000Z");
const sha1Hasher = new NodeSha1Hasher();

const loginPage: SiteLoginPageState = {
  url: "https://example.com/login",
  title: "Sign in",
  httpStatus: 200,
  hasUsernameField: true,
  hasPasswordField: true,
  hasTotpField: false,
  hasSubmit: true,
};

const totpPage: SiteLoginPageState = {
  url: "https://example.com/login",
  title: "Verification",
  httpStatus: 200,
  hasUsernameField: false,
  hasPasswordField: false,
  hasTotpField: true,
  hasSubmit: true,
};

const dashboardPage: SiteLoginPageState = {
  url: "https://example.com/dashboard",
  title: "Dashboard",
  httpStatus: 200,
  hasUsernameField: false,
  hasPasswordField: false,
  hasTotpField: false,
  hasSubmit: false,
};

const expiredPage: SiteLoginPageState = {
  ...loginPage,
  httpStatus: 401,
};

class MemoryStore implements SiteLoginStore {
  value: SiteLogin | undefined;
  readonly saves: SiteLogin[] = [];

  async get(): Promise<SiteLogin | undefined> {
    return this.value;
  }

  async save(_userId: string, login: SiteLogin): Promise<void> {
    this.value = login;
    this.saves.push(login);
  }

  async delete(): Promise<boolean> {
    const deleted = this.value !== undefined;
    this.value = undefined;
    return deleted;
  }
}

interface PageSpec {
  readonly states: readonly SiteLoginPageState[];
  readonly cookies?: readonly SiteSessionCookie[];
}

class FakeBrowser implements SiteLoginBrowser {
  readonly opens: { readonly url: string; readonly session?: SiteSession }[] = [];
  readonly fills: (
    | { readonly kind: "credentials"; readonly username: string; readonly password: string }
    | { readonly kind: "totp"; readonly code: string }
  )[] = [];
  readonly submits: string[] = [];

  constructor(private readonly pages: (url: string) => PageSpec) {}

  async open(url: string, session?: SiteSession): Promise<SiteLoginPage> {
    this.opens.push({ url, ...(session ? { session } : {}) });
    return new FakePage(this, this.pages(url));
  }
}

class FakePage implements SiteLoginPage {
  private index = 0;

  constructor(
    private readonly browser: FakeBrowser,
    private readonly spec: PageSpec,
  ) {}

  async state(): Promise<SiteLoginPageState> {
    return this.spec.states[Math.min(this.index, this.spec.states.length - 1)] ?? loginPage;
  }

  async fillCredentials(username: string, password: string): Promise<void> {
    this.browser.fills.push({ kind: "credentials", username, password });
  }

  async fillTotp(code: string): Promise<void> {
    this.browser.fills.push({ kind: "totp", code });
  }

  async submit(): Promise<SiteLoginPageState> {
    this.index += 1;
    this.browser.submits.push(`${this.index}`);
    return this.state();
  }

  async cookies(): Promise<readonly SiteSessionCookie[]> {
    return this.spec.cookies ?? [];
  }

  async [Symbol.asyncDispose](): Promise<void> {}
}

function secretValues(extra?: { readonly totpSecret?: string }): Readonly<Record<string, string>> {
  return {
    loginUrl: "https://example.com/login",
    verifyUrl: "https://example.com/dashboard",
    username: USERNAME,
    password: PASSWORD,
    ...(extra?.totpSecret ? { totpSecret: extra.totpSecret } : {}),
  };
}

async function seedLogin(
  store: MemoryStore,
  extra?: { readonly totpSecret?: string },
): Promise<void> {
  const saved = await saveSiteLoginFromSecret(
    store,
    "123",
    "example",
    secretValues(extra),
    "2026-01-01T00:00:00.000Z",
    NOW,
  );
  assert.equal(saved, true);
}

function verifiedLogin(): SiteLogin {
  return {
    service: "example",
    loginUrl: "https://example.com/login",
    verifyUrl: "https://example.com/dashboard",
    credentials: { username: USERNAME, password: PASSWORD },
    credentialsUpdatedAt: "2026-01-01T00:00:00.000Z",
    approval: {
      kind: "owner-supplied-credentials",
      approvedAt: "2026-01-01T00:00:00.000Z",
    },
    state: {
      kind: "verified",
      verifiedAt: "2026-01-01T00:00:00.000Z",
      session: {
        cookies: [COOKIE],
        capturedAt: "2026-01-01T00:00:00.000Z",
        verifiedUrl: "https://example.com/dashboard",
        title: "Dashboard",
      },
    },
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function captureLogger(): { readonly logger: Logger; readonly entries: unknown[] } {
  const entries: unknown[] = [];
  const logger = pino(
    { level: "warn" },
    {
      write(chunk: string) {
        entries.push(chunk);
      },
    },
  );
  return { logger, entries };
}

test("returns approval-required when no login is saved", async () => {
  const store = new MemoryStore();
  const browser = new FakeBrowser(() => ({ states: [loginPage] }));
  const service = new SiteLoginService({ logins: store, browser, sha1Hasher, now: () => NOW });

  const outcome = await service.ensureLogin("123", "example");

  assert.deepEqual(outcome, { kind: "approval-required", service: "example" });
  assert.equal(browser.opens.length, 0);
  assert.equal(store.saves.length, 0);
});

test("signs in from an owner-saved login and stores the session", async () => {
  const store = new MemoryStore();
  await seedLogin(store);
  const browser = new FakeBrowser((url) =>
    url.endsWith("/login")
      ? { states: [loginPage, dashboardPage], cookies: [COOKIE] }
      : { states: [dashboardPage] },
  );
  const { logger, entries } = captureLogger();
  const service = new SiteLoginService({
    logins: store,
    sha1Hasher,
    browser,
    now: () => NOW,
    logger,
  });

  const outcome = await service.ensureLogin("123", "example");

  assert.equal(outcome.kind, "authenticated");
  if (outcome.kind !== "authenticated") return;
  assert.equal(outcome.reusedSession, false);
  assert.equal(outcome.url, dashboardPage.url);
  assert.equal(outcome.title, dashboardPage.title);
  assert.deepEqual(browser.fills, [
    { kind: "credentials", username: USERNAME, password: PASSWORD },
  ]);
  assert.equal(store.value?.state.kind, "verified");
  assert.equal(store.value?.lastVerifiedAt, NOW.toISOString());
  assert.deepEqual(store.value?.state, {
    kind: "verified",
    verifiedAt: NOW.toISOString(),
    session: {
      cookies: [COOKIE],
      capturedAt: NOW.toISOString(),
      verifiedUrl: dashboardPage.url,
      title: dashboardPage.title,
    },
  });
  assert.equal(JSON.stringify(outcome).includes(PASSWORD), false);
  assert.equal(JSON.stringify(outcome).includes(USERNAME), false);
  assert.equal(JSON.stringify(entries).includes(PASSWORD), false);
});

test("reuses a verified session without filling credentials", async () => {
  const store = new MemoryStore();
  store.value = verifiedLogin();
  const browser = new FakeBrowser(() => ({ states: [dashboardPage], cookies: [COOKIE] }));
  const service = new SiteLoginService({ logins: store, browser, sha1Hasher, now: () => NOW });

  const outcome = await service.ensureLogin("123", "example");

  assert.equal(outcome.kind, "authenticated");
  if (outcome.kind === "authenticated") assert.equal(outcome.reusedSession, true);
  assert.equal(browser.fills.length, 0);
  assert.equal(browser.opens.length, 1);
  assert.equal(browser.opens[0]?.url, "https://example.com/dashboard");
  assert.deepEqual(browser.opens[0]?.session?.cookies, [COOKIE]);
});

test("re-signs in once when the saved session expired", async () => {
  const store = new MemoryStore();
  store.value = verifiedLogin();
  const browser = new FakeBrowser((url) =>
    url.endsWith("/dashboard")
      ? { states: [expiredPage], cookies: [COOKIE] }
      : { states: [loginPage, dashboardPage], cookies: [COOKIE] },
  );
  const service = new SiteLoginService({ logins: store, browser, sha1Hasher, now: () => NOW });

  const outcome = await service.ensureLogin("123", "example");

  assert.equal(outcome.kind, "authenticated");
  if (outcome.kind === "authenticated") assert.equal(outcome.reusedSession, false);
  assert.equal(browser.opens.length, 2);
  assert.equal(browser.submits.length, 1);
  assert.equal(store.value?.state.kind, "verified");
});

test("injects a generated TOTP code without returning the secret", async () => {
  const store = new MemoryStore();
  await seedLogin(store, { totpSecret: TOTP_SECRET });
  const browser = new FakeBrowser(() => ({
    states: [loginPage, totpPage, dashboardPage],
    cookies: [COOKIE],
  }));
  const { logger, entries } = captureLogger();
  const service = new SiteLoginService({
    logins: store,
    sha1Hasher,
    browser,
    now: () => NOW,
    logger,
  });

  const outcome = await service.ensureLogin("123", "example");

  assert.equal(outcome.kind, "authenticated");
  assert.deepEqual(browser.fills, [
    { kind: "credentials", username: USERNAME, password: PASSWORD },
    { kind: "totp", code: generateTotp(TOTP_SECRET, NOW, (data) => sha1Hasher.hash(data)) },
  ]);
  assert.equal(JSON.stringify(outcome).includes(TOTP_SECRET), false);
  assert.equal(JSON.stringify(entries).includes(TOTP_SECRET), false);
});

test("stops when a verification code is required but no secret is saved", async () => {
  const store = new MemoryStore();
  await seedLogin(store);
  const browser = new FakeBrowser(() => ({ states: [loginPage, totpPage] }));
  const service = new SiteLoginService({
    logins: store,
    sha1Hasher,
    browser,
    now: () => NOW,
  });

  const outcome = await service.ensureLogin("123", "example");

  assert.deepEqual(outcome, {
    kind: "failed",
    service: "example",
    reason: "totp-required",
    url: totpPage.url,
    title: totpPage.title,
  });
  assert.equal(browser.submits.length, 1);
  assert.equal(store.value?.state.kind, "failed");
});

test("does not loop when the login is rejected", async () => {
  const store = new MemoryStore();
  await seedLogin(store);
  const browser = new FakeBrowser(() => ({ states: [loginPage] }));
  const service = new SiteLoginService({
    logins: store,
    sha1Hasher,
    browser,
    now: () => NOW,
  });

  const outcome = await service.ensureLogin("123", "example");

  assert.equal(outcome.kind, "failed");
  if (outcome.kind === "failed") assert.equal(outcome.reason, "login-rejected");
  assert.equal(browser.submits.length, 1);
});

test("saves only valid owner-supplied login fields", async () => {
  const store = new MemoryStore();

  assert.equal(
    await saveSiteLoginFromSecret(
      store,
      "123",
      "example",
      secretValues(),
      "2026-01-01T00:00:00.000Z",
      NOW,
    ),
    true,
  );
  assert.equal(store.value?.approval.kind, "owner-supplied-credentials");
  assert.equal(store.value?.credentials.username, USERNAME);

  assert.equal(
    await saveSiteLoginFromSecret(
      store,
      "123",
      "example",
      { loginUrl: "file:///tmp/login.html", username: USERNAME, password: PASSWORD },
      "2026-01-01T01:00:00.000Z",
      NOW,
    ),
    false,
  );
  assert.equal(store.saves.length, 1);
});

test("keeps browser errors and logs free of saved values", async () => {
  const store = new MemoryStore();
  await seedLogin(store, { totpSecret: TOTP_SECRET });
  const sentinel = `${PASSWORD} ${TOTP_SECRET}`;
  const browser: SiteLoginBrowser = {
    async open() {
      throw new Error(sentinel);
    },
  };
  const { logger, entries } = captureLogger();
  const service = new SiteLoginService({
    logins: store,
    sha1Hasher,
    browser,
    now: () => NOW,
    logger,
  });

  const outcome = await service.ensureLogin("123", "example");

  assert.deepEqual(outcome, {
    kind: "failed",
    service: "example",
    reason: "browser-unavailable",
  });
  assert.equal(JSON.stringify(outcome).includes(sentinel), false);
  assert.equal(JSON.stringify(entries).includes(PASSWORD), false);
  assert.equal(JSON.stringify(entries).includes(TOTP_SECRET), false);
  assert.equal(store.value?.state.kind, "failed");
});
