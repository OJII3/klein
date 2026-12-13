import assert from "node:assert/strict";
import test from "node:test";

import { ShellCommandOutputLimitError, ShellCommandTimeoutError } from "./shell-command-error";

test("ShellCommandTimeoutError carries the timeout code and message", () => {
  const error = new ShellCommandTimeoutError(20);
  assert.equal(error.code, "timeout");
  assert.equal(error.timeoutSeconds, 20);
  assert.equal(error.message, "timeout:20");
  assert.equal(error.name, "ShellCommandTimeoutError");
});

test("ShellCommandOutputLimitError carries the output limit code and message", () => {
  const error = new ShellCommandOutputLimitError(4096);
  assert.equal(error.code, "output_limit_exceeded");
  assert.equal(error.maxOutputBytes, 4096);
  assert.equal(error.message, "output limit exceeded: 4096 bytes");
  assert.equal(error.name, "ShellCommandOutputLimitError");
});
