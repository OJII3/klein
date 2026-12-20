import assert from "node:assert/strict";
import test from "node:test";

import { ApiError } from "./api-error";
import { errorText } from "./error-text";

test("errorText returns the Error message when available", () => {
  assert.equal(errorText(new Error("Request failed"), "fallback"), "Request failed");
});

test("errorText preserves ApiError status and code on the error", () => {
  const error = new ApiError(404, "not_found", "Memory not found");
  assert.equal(error.status, 404);
  assert.equal(error.code, "not_found");
  assert.equal(errorText(error, "fallback"), "Memory not found");
});

test("errorText returns the fallback for non-Error values", () => {
  assert.equal(errorText("denied", "fallback"), "fallback");
  assert.equal(errorText(null, "fallback"), "fallback");
});
