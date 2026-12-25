import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTH_VERIFY_OUTPUT_MAX_LENGTH,
  summarizeAuthVerifyOutput,
  validateAuthRequestDraft,
  validateAuthRequestVerify,
} from "./auth-request";

const draft = {
  userId: "123",
  channelId: "channel-1",
  accessScope: "user:123" as const,
  workerId: "worker-1",
  service: "github",
  label: "GitHub",
  reason: "gh CLI のログインが必要です",
  url: "https://github.com/login/device",
};

test("accepts a read-only verification command", () => {
  assert.equal(validateAuthRequestVerify("gh auth status"), undefined);
  assert.equal(validateAuthRequestDraft({ ...draft, verify: "gh auth status" }), undefined);
});

test("rejects a blank verification command", () => {
  assert.equal(validateAuthRequestVerify("   "), "The verify command must not be empty.");
});

test("rejects a multi-line verification command", () => {
  assert.equal(
    validateAuthRequestVerify("gh auth status\nrm -rf /"),
    "The verify command must be a single line.",
  );
  assert.equal(
    validateAuthRequestVerify("gh auth status\rrm -rf /"),
    "The verify command must be a single line.",
  );
  assert.equal(
    validateAuthRequestDraft({ ...draft, verify: "gh auth status\nrm -rf /" }),
    "The verify command must be a single line.",
  );
});

test("rejects a verification command with shell operators", () => {
  for (const command of [
    "gh auth status; rm -rf /",
    "gh auth status && whoami",
    "gh auth status | sh",
    "gh auth status > /tmp/out",
    "gh auth status $(whoami)",
    "gh auth status `whoami`",
  ]) {
    assert.equal(
      validateAuthRequestVerify(command),
      "The verify command must be a single read-only command without shell operators.",
    );
  }
});

test("rejects a verification command longer than the limit", () => {
  assert.equal(validateAuthRequestVerify("a".repeat(300)), undefined);
  assert.equal(
    validateAuthRequestVerify("a".repeat(301)),
    "The verify command must be at most 300 characters.",
  );
});

test("collapses the command output into one line", () => {
  assert.equal(
    summarizeAuthVerifyOutput("  Logged in to github.com\n\nas octocat\t(keyring)\n"),
    "Logged in to github.com as octocat (keyring)",
  );
});

test("caps the command output", () => {
  const summary = summarizeAuthVerifyOutput("x".repeat(2_000));

  assert.equal(summary.length, AUTH_VERIFY_OUTPUT_MAX_LENGTH);
  assert.match(summary, /…$/u);
});
