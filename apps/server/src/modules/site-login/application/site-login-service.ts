import type { Logger } from "pino";

import {
  generateTotp,
  isSiteLoginService,
  siteLoginFromSecret,
  type SiteLogin,
  type SiteLoginFailureReason,
  type SiteLoginOutcome,
  type SiteSessionExpiredReason,
} from "../domain/site-login";
import type {
  SiteLoginPage,
  SiteLoginPageState,
  SiteLoginBrowser,
} from "../ports/site-login-browser";
import type { Sha1Hasher } from "../ports/sha1-hasher";
import type { SiteLoginStore } from "../ports/site-login-store";

export interface SiteLoginServiceDependencies {
  readonly logins: SiteLoginStore;
  readonly browser: SiteLoginBrowser;
  readonly sha1Hasher: Sha1Hasher;
  readonly now?: () => Date;
  readonly logger?: Logger;
}

export async function saveSiteLoginFromSecret(
  logins: SiteLoginStore,
  userId: string,
  service: string,
  values: Readonly<Record<string, string>>,
  updatedAt: string,
  now: Date,
): Promise<boolean> {
  const login = siteLoginFromSecret(service, { values, updatedAt }, now);
  if (!login) return false;
  await logins.save(userId, login);
  return true;
}

type SessionVerification =
  | { readonly kind: "valid"; readonly url: string; readonly title: string }
  | { readonly kind: "expired"; readonly reason: SiteSessionExpiredReason }
  | { readonly kind: "failed"; readonly reason: SiteLoginFailureReason };

export class SiteLoginService {
  private readonly now: () => Date;
  private readonly inFlight = new Map<string, Promise<SiteLoginOutcome>>();

  constructor(private readonly dependencies: SiteLoginServiceDependencies) {
    this.now = dependencies.now ?? (() => new Date());
  }

  ensureLogin(userId: string, service: string): Promise<SiteLoginOutcome> {
    if (!isSiteLoginService(service)) {
      return Promise.resolve({ kind: "failed", service, reason: "invalid-credentials" });
    }

    const key = `${userId}\u0000${service}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const task = this.ensureLoginOnce(userId, service);
    this.inFlight.set(key, task);
    task
      .finally(() => {
        if (this.inFlight.get(key) === task) this.inFlight.delete(key);
      })
      .catch(() => undefined);
    return task;
  }

  private async ensureLoginOnce(userId: string, service: string): Promise<SiteLoginOutcome> {
    const login = await this.dependencies.logins.get(userId, service);
    if (!login) return { kind: "approval-required", service };

    if (login.state.kind !== "verified") return this.performLogin(userId, login);

    const verification = await this.verify(userId, login);
    if (verification.kind === "valid") {
      return {
        kind: "authenticated",
        service,
        url: verification.url,
        title: verification.title,
        reusedSession: true,
      };
    }

    const now = this.now().toISOString();
    const next: SiteLogin =
      verification.kind === "expired"
        ? {
            ...login,
            state: { kind: "expired", expiredAt: now, reason: verification.reason },
            updatedAt: now,
          }
        : {
            ...login,
            state: { kind: "failed", failedAt: now, reason: verification.reason },
            updatedAt: now,
          };
    await this.dependencies.logins.save(userId, next);
    return verification.kind === "expired"
      ? this.performLogin(userId, next)
      : { kind: "failed", service, reason: verification.reason };
  }

  private async verify(userId: string, login: SiteLogin): Promise<SessionVerification> {
    if (login.state.kind !== "verified") {
      return { kind: "expired", reason: "missing-session" };
    }

    let page: SiteLoginPage | undefined;
    try {
      page = await this.dependencies.browser.open(
        login.verifyUrl ?? login.state.session.verifiedUrl,
        login.state.session,
      );
      const state = await page.state();
      if (state.httpStatus === 401) return { kind: "expired", reason: "http-401" };
      if (state.httpStatus === 403) return { kind: "expired", reason: "http-403" };
      if (state.hasPasswordField) return { kind: "expired", reason: "login-page" };
      if (state.httpStatus !== undefined && state.httpStatus >= 400) {
        return { kind: "failed", reason: "login-rejected" };
      }

      const now = this.now().toISOString();
      const session = {
        ...login.state.session,
        cookies: await page.cookies(),
        capturedAt: now,
        verifiedUrl: state.url,
        title: state.title,
      };
      await this.dependencies.logins.save(userId, {
        ...login,
        state: { kind: "verified", verifiedAt: now, session },
        lastVerifiedAt: now,
        updatedAt: now,
      });
      return { kind: "valid", url: state.url, title: state.title };
    } catch {
      this.dependencies.logger?.warn(
        { event: "site_login_verify_failed", service: login.service },
        "Failed to verify a saved site session",
      );
      return { kind: "failed", reason: "browser-unavailable" };
    } finally {
      await page?.[Symbol.asyncDispose]();
    }
  }

  private async performLogin(userId: string, login: SiteLogin): Promise<SiteLoginOutcome> {
    let page: SiteLoginPage | undefined;
    try {
      page = await this.dependencies.browser.open(
        login.loginUrl,
        login.state.kind === "verified" ? login.state.session : undefined,
      );
      let state = await page.state();

      if (state.hasPasswordField) {
        if (!state.hasUsernameField || !state.hasSubmit) {
          return this.markFailed(userId, login, "login-form-not-found", state);
        }
        await page.fillCredentials(login.credentials.username, login.credentials.password);
        state = await page.submit();

        if (state.hasTotpField) {
          if (!login.credentials.totpSecret) {
            return this.markFailed(userId, login, "totp-required", state);
          }
          let code: string;
          try {
            code = generateTotp(login.credentials.totpSecret, this.now(), (data) =>
              this.dependencies.sha1Hasher.hash(data),
            );
          } catch {
            return this.markFailed(userId, login, "totp-required", state);
          }
          await page.fillTotp(code);
          state = await page.submit();
        }
      }

      if (state.hasPasswordField) {
        return this.markFailed(userId, login, "login-rejected", state);
      }
      if (state.hasTotpField) {
        return this.markFailed(userId, login, "totp-required", state);
      }
      if (state.httpStatus !== undefined && state.httpStatus >= 400) {
        return this.markFailed(userId, login, "login-rejected", state);
      }

      const now = this.now().toISOString();
      const session = {
        cookies: await page.cookies(),
        capturedAt: now,
        verifiedUrl: state.url,
        title: state.title,
      };
      await this.dependencies.logins.save(userId, {
        ...login,
        state: { kind: "verified", verifiedAt: now, session },
        lastVerifiedAt: now,
        updatedAt: now,
      });
      return {
        kind: "authenticated",
        service: login.service,
        url: state.url,
        title: state.title,
        reusedSession: false,
      };
    } catch {
      this.dependencies.logger?.warn(
        { event: "site_login_failed", service: login.service },
        "Failed to sign in to a saved site",
      );
      return this.markFailed(userId, login, "browser-unavailable");
    } finally {
      await page?.[Symbol.asyncDispose]();
    }
  }

  private async markFailed(
    userId: string,
    login: SiteLogin,
    reason: SiteLoginFailureReason,
    state?: SiteLoginPageState,
  ): Promise<SiteLoginOutcome> {
    const now = this.now().toISOString();
    await this.dependencies.logins.save(userId, {
      ...login,
      state: { kind: "failed", failedAt: now, reason },
      updatedAt: now,
    });
    return {
      kind: "failed",
      service: login.service,
      reason,
      ...(state ? { url: state.url, title: state.title } : {}),
    };
  }
}
