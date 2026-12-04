import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "@agents/testing/test-stubs";
import type { SiteLoginOutcome } from "@modules/site-login/domain/site-login";
import { createSiteLoginTools, type SiteLoginEnsurer } from "./site-login";

test("returns the reached page for a reused session", async () => {
  const requested: { readonly userId: string; readonly service: string }[] = [];
  const ensurer: SiteLoginEnsurer = {
    async ensureLogin(userId, service) {
      requested.push({ userId, service });
      return {
        kind: "authenticated",
        service,
        url: "https://example.com/dashboard",
        title: "Dashboard",
        reusedSession: true,
      };
    },
  };
  const tool = createSiteLoginTools({ logins: ensurer, userId: "123" })[0];
  assert.ok(tool);
  const ctx = await createStubExtensionToolContext();

  const result = await tool.execute("tool-call", { service: "example" }, undefined, undefined, ctx);
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";

  assert.deepEqual(requested, [{ userId: "123", service: "example" }]);
  assert.match(text, /saved example session is still active/u);
  assert.match(text, /https:\/\/example\.com\/dashboard/u);
  assert.deepEqual(result.details, {
    service: "example",
    status: "authenticated",
    url: "https://example.com/dashboard",
    title: "Dashboard",
    reusedSession: true,
  });
});

test("tells the model which fields to request when no login is saved", async () => {
  const ensurer: SiteLoginEnsurer = {
    async ensureLogin() {
      return { kind: "approval-required", service: "example" };
    },
  };
  const tool = createSiteLoginTools({ logins: ensurer, userId: "123" })[0];
  assert.ok(tool);
  const ctx = await createStubExtensionToolContext();

  const result = await tool.execute("tool-call", { service: "example" }, undefined, undefined, ctx);
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";

  assert.match(text, /No usable login is saved for example/u);
  assert.match(text, /secret_request/u);
  assert.match(text, /loginUrl, username, password/u);
  assert.match(text, /Never ask for credentials in the conversation/u);
  assert.deepEqual(result.details, { service: "example", status: "approval-required" });
});

test("reports a failed login without saved values", async () => {
  const outcome: SiteLoginOutcome = {
    kind: "failed",
    service: "example",
    reason: "login-rejected",
    url: "https://example.com/login",
    title: "Sign in",
  };
  const ensurer: SiteLoginEnsurer = {
    async ensureLogin() {
      return outcome;
    },
  };
  const tool = createSiteLoginTools({ logins: ensurer, userId: "123" })[0];
  assert.ok(tool);
  const ctx = await createStubExtensionToolContext();

  const result = await tool.execute("tool-call", { service: "example" }, undefined, undefined, ctx);
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";

  assert.match(text, /was not accepted/u);
  assert.match(text, /update the saved credentials with secret_request/u);
  assert.deepEqual(result.details, {
    service: "example",
    status: "failed",
    reason: "login-rejected",
    url: "https://example.com/login",
    title: "Sign in",
  });
});
