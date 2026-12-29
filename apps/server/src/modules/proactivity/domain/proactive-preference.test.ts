import assert from "node:assert/strict";

import { test } from "bun:test";

import { ProactivePreferenceError } from "./proactive-preference";

test("reports proactive preference error names and codes", () => {
  const error = new ProactivePreferenceError("invalid_until", "until");
  assert.equal(error.name, "ProactivePreferenceError");
  assert.equal(error.code, "invalid_until");
  assert.equal(error.detail, "until");
  assert.equal(error.message, "invalid_until");
});
