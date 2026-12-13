import assert from "node:assert/strict";
import { Script } from "node:vm";
import { describe, test } from "node:test";

import {
  focusScript,
  NAVIGATION_STATUS_SCRIPT,
  PAGE_STATE_SCRIPT,
  SUBMIT_SCRIPT,
} from "./cdp-login-scripts";

function expectParsesAsScript(script: string): void {
  assert.doesNotThrow(() => new Script(script));
}

function selectionLine(script: string): string | undefined {
  return script.split("\n").find((line) => line.includes("const input ="));
}

describe("cdp login page scripts", () => {
  test("page state script parses and reports the login fields", () => {
    expectParsesAsScript(PAGE_STATE_SCRIPT);
    assert.match(PAGE_STATE_SCRIPT, /hasUsernameField/u);
    assert.match(PAGE_STATE_SCRIPT, /hasPasswordField/u);
    assert.match(PAGE_STATE_SCRIPT, /hasTotpField/u);
    assert.match(PAGE_STATE_SCRIPT, /hasSubmit/u);
    assert.match(PAGE_STATE_SCRIPT, /input\.type === "password"/u);
    assert.match(PAGE_STATE_SCRIPT, /one-time-code/u);
  });

  test("submit script parses and falls back to submitting the form", () => {
    expectParsesAsScript(SUBMIT_SCRIPT);
    assert.match(SUBMIT_SCRIPT, /submit\.click\(\)/u);
    assert.match(SUBMIT_SCRIPT, /form\.requestSubmit\(\)/u);
  });

  test("navigation status script parses and reads the navigation entry", () => {
    expectParsesAsScript(NAVIGATION_STATUS_SCRIPT);
    assert.match(NAVIGATION_STATUS_SCRIPT, /getEntriesByType\("navigation"\)/u);
    assert.match(NAVIGATION_STATUS_SCRIPT, /responseStatus/u);
  });

  test("focus script embeds the requested field kind as a quoted literal", () => {
    for (const kind of ["username", "password", "totp"] as const) {
      const script = focusScript(kind);
      expectParsesAsScript(script);
      assert.ok(script.includes(`"${kind}" === "username"`));
      assert.ok(script.includes(`"${kind}" === "password"`));
      assert.match(script, /document\.activeElement === input/u);
    }
  });

  test("focus scripts for different kinds differ only in the embedded literal", () => {
    const username = focusScript("username");
    const password = focusScript("password");
    const totp = focusScript("totp");
    assert.notEqual(username, password);
    assert.notEqual(password, totp);
    assert.equal(
      selectionLine(username)?.replaceAll('"username" ===', '"password" ==='),
      selectionLine(password),
    );
    assert.equal(
      selectionLine(password)?.replaceAll('"password" ===', '"totp" ==='),
      selectionLine(totp),
    );
    assert.equal(username.split("\n").length, password.split("\n").length);
  });
});
