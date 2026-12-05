import assert from "node:assert/strict";
import test from "node:test";

import { displaySocketPath } from "./display";

test("maps a local X display to its Unix socket", () => {
  assert.equal(displaySocketPath(":98"), "/tmp/.X11-unix/X98");
  assert.equal(displaySocketPath(":99.0"), "/tmp/.X11-unix/X99");
});

test("ignores displays that are not local X sockets", () => {
  assert.equal(displaySocketPath("localhost:10.0"), undefined);
  assert.equal(displaySocketPath("wayland-0"), undefined);
  assert.equal(displaySocketPath(""), undefined);
});
