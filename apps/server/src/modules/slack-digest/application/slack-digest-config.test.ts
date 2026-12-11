import assert from "node:assert/strict";
import test from "node:test";

import { resolveSlackDigestConfig } from "./slack-digest-config";

test("stays disabled without an inbox directory", () => {
  assert.equal(resolveSlackDigestConfig(undefined), undefined);
  assert.equal(resolveSlackDigestConfig({ enabled: false }), undefined);
  assert.equal(
    resolveSlackDigestConfig({ enabled: false, inboxDir: "/tmp/digest-outbox" }),
    undefined,
  );
});

test("resolves the inbox directory when enabled", () => {
  assert.deepEqual(resolveSlackDigestConfig({ enabled: true, inboxDir: "/tmp/digest-outbox" }), {
    inboxDir: "/tmp/digest-outbox",
  });
});

test("throws a clear error when enabled without an inbox directory", () => {
  assert.throws(
    () => resolveSlackDigestConfig({ enabled: true }),
    /features\.slackDigest\.enabled requires features\.slackDigest\.inboxDir/u,
  );
  assert.throws(() => resolveSlackDigestConfig({ enabled: true, inboxDir: "" }), /inboxDir/u);
});
