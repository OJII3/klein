import assert from "node:assert/strict";
import test from "node:test";

import { errorText } from "./error-text";

test("errorText returns the Error message when available", () => {
  assert.equal(errorText(new Error("Request failed"), "fallback"), "Request failed");
});

test("errorText returns the fallback for non-Error values", () => {
  assert.equal(errorText("denied", "fallback"), "fallback");
  assert.equal(errorText(null, "fallback"), "fallback");
});
